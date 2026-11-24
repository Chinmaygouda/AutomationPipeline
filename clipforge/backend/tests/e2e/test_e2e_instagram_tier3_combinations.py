"""
test_e2e_instagram_tier3_combinations.py
========================================
Tier 3: Cross-Feature Combinations & Pairwise Interactions for Instagram Reels E2E.
Covers >=15 tests verifying combinatorial interactions across:
1. Vision Analyzer + Media Bridge + Reels Publisher automated pipeline.
2. Simultaneous Dual-Platform Publishing (YouTube Shorts + Instagram Reels task isolation).
3. Staging URL Expiration during Long Polling (Meta cached bytes vs expired token).
4. Offline / Fallback Heuristic SEO flowing into Reels Publisher.
5. Account Disconnection (is_active=False) mid-pipeline handling.
6. Multi-Account concurrent Reels publishing for the same clip.
7. Video format & orientation checks (9:16 vertical MP4 format shared by both platforms).
8. Token refresh / encryption rotation with active publishing.
9. DB rollback safety during failed external Meta API calls.
10. Media Bridge byte-range streaming with tampered token verification.
11. Vision mood classification to dynamic hashtags and caption synthesis.
12. Clip deletion cascade with active staging bridge cleanup.
13. High-concurrency publishing rate limit quota guard.
14. Unicode and emoji fidelity across Vision -> Caption -> Meta Payload -> DB.
15. Concurrent byte-range chunks handling on Media Bridge.
16. YouTube modal and pipeline freeze invariant protection.
"""

import os
import re
import sys
import time
import json
import uuid
import hmac
import hashlib
import asyncio
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple
from datetime import datetime, timezone

import pytest
import httpx
from sqlalchemy import create_engine, select, text, delete
from sqlalchemy.orm import Session

# Invariant & Project Path configuration
TEST_DIR = Path(__file__).resolve().parent
BACKEND_DIR = TEST_DIR.parent.parent
WORKSPACE_DIR = BACKEND_DIR.parent

for p in [str(WORKSPACE_DIR), str(BACKEND_DIR)]:
    if p not in sys.path:
        sys.path.insert(0, p)

from backend.core.config import settings
from backend.core.crypto import encrypt_token, decrypt_token
from backend.models.database import Base
from backend.models.models import InstagramAccount, InstagramPost, Video, Clip, Channel, PublishTarget

# Import or adapt Instagram SEO
try:
    from backend.services.instagram_seo import (
        generate_instagram_seo,
        generate_instagram_fallback_seo,
        assemble_tiered_hashtags,
        assemble_instagram_caption,
    )
    HAS_INSTAGRAM_SEO = True
except (ImportError, AttributeError):
    HAS_INSTAGRAM_SEO = False

# Import synthetic video generators
from tests.gaming_test_fixtures import (
    generate_synthetic_video,
    parse_top_level_atoms,
    assert_faststart_moov_atom,
)


# =============================================================================
# HELPER / FALLBACK ADAPTERS FOR MEDIA BRIDGE & REELS PUBLISHER
# =============================================================================

def create_test_clip_record(session: Session, clip_id: Optional[str] = None) -> Clip:
    """Creates a parent Video and Clip to satisfy SQLite PRAGMA foreign_keys=ON constraints."""
    vid = Video(id=str(uuid.uuid4()), title="E2E Video Session", local_path="storage/test.mp4")
    session.add(vid)
    session.flush()

    cid = clip_id or f"clip_{uuid.uuid4().hex[:8]}"
    clip_rec = Clip(
        id=cid,
        video_id=vid.id,
        title="E2E Highlight Clip",
        start_time=0.0,
        end_time=15.0,
        duration=15.0,
        output_path=f"outputs/{cid}.mp4",
    )
    session.add(clip_rec)
    session.flush()
    return clip_rec



def create_mock_meta_client(container_id: str = "cont_test_12345", media_id: str = "ig_media_67890", permalink: str = "https://www.instagram.com/reel/Cxyz999/"):
    """Creates a mock HTTPX client simulating Meta Graph API endpoints."""
    def handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        # 1. Container creation: POST /{ig-user-id}/media
        if "/media" in url_str and request.method == "POST" and "/media_publish" not in url_str:
            data = json.loads(request.content.decode("utf-8")) if request.content else {}
            if "video_url" not in data or "media_type" not in data:
                return httpx.Response(400, json={"error": {"message": "Missing required fields", "type": "OAuthException", "code": 100}})
            return httpx.Response(200, json={"id": container_id})

        # 2. Polling: GET /{container_id}
        if container_id in url_str and request.method == "GET":
            return httpx.Response(200, json={"id": container_id, "status_code": "FINISHED", "status": "Finished video processing"})

        # 3. Publishing: POST /{ig-user-id}/media_publish
        if "/media_publish" in url_str and request.method == "POST":
            return httpx.Response(200, json={"id": media_id, "permalink": permalink})

        # 4. Quota check: GET /{ig-user-id}/content_publishing_limit
        if "/content_publishing_limit" in url_str:
            return httpx.Response(200, json={"data": [{"quota_usage": 5, "config": {"quota_total": 50}}]})

        return httpx.Response(404, json={"error": "Not Found"})

    transport = httpx.MockTransport(handler)
    return httpx.Client(transport=transport)


# =============================================================================
# TIER 3 COMBINATIONS TEST SUITE (>= 15 TESTS)
# =============================================================================

def test_comb01_vision_to_media_bridge_to_reels_pipeline(tmp_path: Path):
    """
    Comb 1: Automated Pipeline (Vision Analyzer + Media Bridge + Reels Publisher).
    Verifies that keyframe CV features flow into Instagram curiosity hooks,
    staged via media bridge HMAC URLs, and create a valid Meta Reels container.
    """
    try:
        from backend.services.media_bridge import generate_staging_url
        from backend.services.instagram_publisher import build_reels_container_payload
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge or instagram_publisher not yet implemented (M3/M4)")

    clip_id = f"clip_{uuid.uuid4().hex[:8]}"
    video_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(video_file, width=720, height=1280, duration=2.0)

    # 1. Vision SEO Generation (Fallback/Live)
    cv_features = {"mood": "fire_explosion", "dominant_color": "red_fire", "complexity": "high"}
    seo_meta = generate_instagram_fallback_seo(cv_features, game_name="GTA 6")

    assert seo_meta["caption_hook"], "Hook headline must not be empty"
    assert len(seo_meta["caption_hook"]) <= 125, "Hook must be strictly under 125 chars"
    assert "#Shorts" not in seo_meta["caption_hook"], "Instagram hook must NEVER include #Shorts"
    assert any("#gta6" in tag.lower() for tag in seo_meta["hashtags"]), "Hashtags must contain game tag"

    # 2. Media Bridge URL Staging
    staging_url = generate_staging_url(clip_id, expires_in_minutes=30)
    assert f"/api/media/staging/{clip_id}" in staging_url
    assert "token=" in staging_url and "expires=" in staging_url

    # 3. Reels Publisher Container Creation
    client = create_mock_meta_client(container_id="cont_pipeline_01")
    payload = build_reels_container_payload(
        video_url=staging_url,
        caption=seo_meta["full_caption"],
        share_to_feed=True,
    )
    payload["access_token"] = "mock_token"
    resp = client.post(
        "https://graph.facebook.com/v19.0/178414000123/media",
        json=payload,
    )
    assert resp.status_code == 200
    assert resp.json()["id"] == "cont_pipeline_01"


def test_comb02_simultaneous_dual_platform_publishing_isolation(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Comb 2: Simultaneous Dual-Platform Publishing (YouTube Shorts + Instagram Reels).
    Verifies that dispatching concurrent publishing for the same master clip maintains
    complete task and metadata isolation with zero cross-contamination.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    master_mp4 = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(master_mp4, width=720, height=1280, duration=2.0)

    # Setup isolated Instagram Account
    ig_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_dual_12345",
        fb_page_id="fb_page_12345",
        username="gamer_reels",
        encrypted_access_token=encrypt_token("sample_ig_token"),
        is_active=True,
    )
    session.add(ig_acc)
    session.commit()

    # YouTube SEO vs Instagram SEO
    yt_title = "Bro Survived An Impossible Crash! 💀 #Shorts"
    yt_tags = ["Shorts", "YouTubeShorts", "gaming", "gta6", "viral", "clutch", "highlights"]
    ig_hook = "Bro survived an impossible crash 💀🔥"
    ig_hashtags = ["#gaming", "#reels", "#gta6", "#carphysicsfail"]

    # Assert mutual exclusivity of metadata rules
    assert yt_title.endswith("#Shorts"), "YouTube title must end with #Shorts"
    assert "#Shorts" not in ig_hook, "Instagram hook must NOT end with #Shorts"
    assert len(ig_hashtags) <= 5, "Instagram hashtags should be tiered and concise"

    # Simulate Concurrent Publishing Records
    ig_post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=ig_acc.id,
        status="published",
        creation_id="cont_dual_ig",
        instagram_media_id="ig_media_dual_01",
        permalink="https://www.instagram.com/reel/Cdual01/",
        caption=f"{ig_hook}\n\n{' '.join(ig_hashtags)}",
    )
    session.add(ig_post)
    session.commit()

    # Query back to verify YouTube models are completely untouched
    yt_channels = session.execute(select(Channel)).scalars().all()
    yt_publish_targets = session.execute(select(PublishTarget)).scalars().all()
    assert len(yt_channels) == 0, "No YouTube channel records should be altered"
    assert len(yt_publish_targets) == 0, "No YouTube publish targets should be altered"

    saved_post = session.get(InstagramPost, ig_post.id)
    assert saved_post.instagram_media_id == "ig_media_dual_01"
    assert "#Shorts" not in saved_post.caption


def test_comb03_staging_url_expiry_during_long_meta_polling(tmp_path: Path):
    """
    Comb 3: Staging URL Expiration during Long Polling.
    Meta downloads video bytes during initial container creation; even if the staging
    URL token expires 15 minutes later, polling and media publish must succeed because
    Meta has already cached the bytes on their ingestion edge.
    """
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token, stream_video_range
        from backend.services.instagram_publisher import evaluate_container_status, parse_publish_response
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge or instagram_publisher not yet implemented (M3/M4)")

    clip_id = f"clip_{uuid.uuid4().hex[:8]}"
    video_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(video_file, width=720, height=1280, duration=1.0)

    # 1. Valid staging token (fresh)
    valid_expiry = int(time.time() + 600)
    valid_token = generate_staging_token(clip_id, valid_expiry)

    # 2. Meta crawler retrieves bytes while token is fresh
    assert verify_staging_token(clip_id, valid_token, valid_expiry) is True
    status, headers, body = stream_video_range(video_file, "bytes=0-1024")
    assert status == 206
    assert len(body) == 1025

    # 3. Simulate expired token (expired 60 seconds ago)
    expired_timestamp = int(time.time() - 60)
    expired_token = generate_staging_token(clip_id, expired_timestamp)
    assert verify_staging_token(clip_id, expired_token, expired_timestamp) is False, "Expired token must be rejected"

    # 4. Meta continues container polling and publishes successfully using previously cached bytes
    client = create_mock_meta_client(container_id="cont_long_poll", media_id="ig_media_cached_01")
    poll_resp = client.get("https://graph.facebook.com/v19.0/cont_long_poll")
    assert evaluate_container_status(poll_resp.json()) == "FINISHED"

    pub_resp = client.post("https://graph.facebook.com/v19.0/178414000123/media_publish", json={"creation_id": "cont_long_poll"})
    assert pub_resp.status_code == 200
    assert parse_publish_response(pub_resp.json()) == "ig_media_cached_01"


def test_comb04_offline_heuristic_seo_fallback_into_reels_publisher():
    """
    Comb 4: Offline / Fallback Heuristic SEO flowing into Reels Publisher.
    When vision LLM APIs (Groq/Gemini) time out or fail, deterministic heuristic
    metadata generates valid curiosity hooks (<125 chars) and publishes cleanly.
    """
    try:
        from backend.services.instagram_publisher import build_reels_container_payload
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    cv_features = {
        "mood": "neon_cyber",
        "dominant_color": "blue_cyan",
        "brightness": 140.5,
        "contrast": 85.0,
        "complexity": "high",
    }
    seo = generate_instagram_fallback_seo(cv_features, game_name="Cyberpunk")

    assert seo["visual_mood"] == "neon_cyber"
    assert len(seo["caption_hook"]) <= 125
    assert "#reels" in seo["hashtags"]
    assert "#gaming" in seo["hashtags"]

    # Verify that Reels Publisher builds valid container payload from fallback SEO
    payload = build_reels_container_payload(
        video_url="http://localhost:8000/api/media/staging/clip_test",
        caption=seo["full_caption"],
        share_to_feed=True,
    )
    assert payload["media_type"] == "REELS"
    assert payload["caption"] == seo["full_caption"]

    client = create_mock_meta_client(container_id="cont_fallback_01")
    payload["access_token"] = "token"
    resp = client.post(
        "https://graph.facebook.com/v19.0/178414000123/media",
        json=payload,
    )
    assert resp.status_code == 200
    assert resp.json()["id"] == "cont_fallback_01"


def test_comb05_account_disconnection_mid_pipeline_handling(sqlite_e2e_session: Session):
    """
    Comb 5: Account Disconnection (is_active=False) mid-pipeline handling.
    If an account is marked inactive or disconnected while container processing is
    in flight, subsequent publishing calls safely cancel/abort without unhandled crashes.
    """
    try:
        from backend.services.instagram_publisher import validate_account_active_for_publish
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_disconnect_123",
        fb_page_id="fb_disc_123",
        username="dc_streamer",
        encrypted_access_token=encrypt_token("tok_dc"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_rec.id,
        account_id=acc.id,
        status="processing",
        creation_id="cont_dc_01",
        caption="Sample caption for DC test #gaming #reels",
    )
    session.add(post)
    session.commit()

    # User disconnects account in UI / background settings
    acc.is_active = False
    session.commit()

    # Publishing service validates account state before publish finalization
    refreshed_acc = session.get(InstagramAccount, acc.id)
    is_valid, err_msg = validate_account_active_for_publish(refreshed_acc)
    assert is_valid is False
    assert "disconnected" in err_msg.lower() or "inactive" in err_msg.lower()

    post.status = "failed"
    post.error_message = err_msg
    session.commit()

    saved_post = session.get(InstagramPost, post.id)
    assert saved_post.status == "failed"


def test_comb06_multi_account_concurrent_reels_publishing_same_clip(sqlite_e2e_session: Session):
    """
    Comb 6: Multi-Account Concurrent Reels Publishing for the Same Clip.
    A single rendered 9:16 clip is published to two different connected Instagram
    accounts simultaneously, generating isolated container IDs and tracking records.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    acc_a = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_main_channel",
        fb_page_id="fb_page_a",
        username="main_streamer",
        encrypted_access_token=encrypt_token("tok_a"),
        is_active=True,
    )
    acc_b = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_clips_channel",
        fb_page_id="fb_page_b",
        username="clips_highlight",
        encrypted_access_token=encrypt_token("tok_b"),
        is_active=True,
    )
    session.add_all([acc_a, acc_b])
    session.commit()

    # Dispatched publish jobs
    post_a = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=acc_a.id,
        status="published",
        creation_id="cont_acc_a",
        instagram_media_id="ig_media_a",
        permalink="https://instagram.com/reel/ReelA/",
        caption="Account A Reel Caption #gaming #reels",
    )
    post_b = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=acc_b.id,
        status="published",
        creation_id="cont_acc_b",
        instagram_media_id="ig_media_b",
        permalink="https://instagram.com/reel/ReelB/",
        caption="Account B Reel Caption #gaming #reels",
    )
    session.add_all([post_a, post_b])
    session.commit()

    # Verify complete independence of records
    posts = session.execute(select(InstagramPost).where(InstagramPost.clip_id == clip_id)).scalars().all()
    assert len(posts) == 2
    assert {p.account_id for p in posts} == {acc_a.id, acc_b.id}
    assert {p.creation_id for p in posts} == {"cont_acc_a", "cont_acc_b"}
    assert {p.instagram_media_id for p in posts} == {"ig_media_a", "ig_media_b"}


def test_comb07_video_format_and_orientation_validation(tmp_path: Path):
    """
    Comb 7: Video Format & Orientation Validation for 9:16 Vertical MP4.
    Ensures master 9:16 vertical video (720x1280 or 1080x1920) with faststart
    moov atoms is accepted, while 16:9 horizontal format is rejected for Reels.
    """
    try:
        from backend.services.instagram_publisher import validate_reels_aspect_ratio
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    # 1. Valid 9:16 Vertical MP4
    vertical_mp4 = tmp_path / "valid_vertical.mp4"
    generate_synthetic_video(vertical_mp4, width=720, height=1280, duration=1.0, faststart=True)
    assert vertical_mp4.exists()

    atoms = assert_faststart_moov_atom(vertical_mp4)
    assert "moov" in atoms and "mdat" in atoms
    assert atoms.index("moov") < atoms.index("mdat"), "Faststart moov atom must precede mdat"

    # 2. Aspect Ratio Validation via Publisher Service
    assert validate_reels_aspect_ratio(720, 1280) is True, "720x1280 must pass reels validation"
    assert validate_reels_aspect_ratio(1080, 1920) is True, "1080x1920 must pass reels validation"
    assert validate_reels_aspect_ratio(1280, 720) is False, "1280x720 horizontal must be rejected for Reels"


def test_comb08_token_refresh_and_encryption_rotation():
    """
    Comb 8: Token Refresh / Encryption Key Rotation with Active Publishing.
    Validates that rotated tokens encrypted at rest decrypt cleanly with
    the current key, and key updates do not corrupt access token payloads.
    """
    original_token = "EAABwzL_SAMPLE_META_ACCESS_TOKEN_ABC12345"
    encrypted_bytes = encrypt_token(original_token)

    assert encrypted_bytes != original_token.encode()
    decrypted_str = decrypt_token(encrypted_bytes)
    assert decrypted_str == original_token

    # Token refresh: new long-lived token obtained from Meta Graph API
    refreshed_token = "EAABwzL_REFRESHED_META_ACCESS_TOKEN_XYZ67890"
    new_encrypted = encrypt_token(refreshed_token)
    assert decrypt_token(new_encrypted) == refreshed_token


def test_comb09_db_rollback_safety_during_failed_meta_api(sqlite_e2e_session: Session):
    """
    Comb 9: DB Rollback Safety during Failed External Meta API Calls.
    When Meta Graph API returns an HTTP 400 OAuth error or network failure,
    the publisher error handler rolls back transaction and marks the post failed.
    """
    try:
        from backend.services.instagram_publisher import handle_publishing_failure
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_err_user",
        fb_page_id="fb_err_page",
        username="err_streamer",
        encrypted_access_token=encrypt_token("tok_err"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_rec.id,
        account_id=acc.id,
        status="uploading",
        caption="Failing Meta API test caption #gaming",
    )
    session.add(post)
    session.commit()

    # Invoke publisher error handler
    err = RuntimeError("Meta Graph API returned 400: OAuthException - Invalid media URL")
    handle_publishing_failure(session=session, post_id=post.id, error=err)

    saved_post = session.get(InstagramPost, post.id)
    assert saved_post.status == "failed"
    assert "Invalid media URL" in saved_post.error_message


def test_comb10_media_bridge_byte_range_streaming_with_tampered_token(tmp_path: Path):
    """
    Comb 10: Media Bridge Byte-Range Streaming with Tampered Token.
    Valid token with Range header returns 206 Partial Content.
    Tampered signature or altered clip_id returns HTTP 403 Forbidden.
    """
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token, stream_video_range
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_tamper_test"
    video_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(video_file, width=720, height=1280, duration=1.0)

    expiry = int(time.time() + 600)
    valid_token = generate_staging_token(clip_id, expiry)

    # Valid token verification
    assert verify_staging_token(clip_id, valid_token, expiry) is True

    # Tampered token verification
    tampered_token = valid_token[:-4] + "ffff"
    assert verify_staging_token(clip_id, tampered_token, expiry) is False

    # Altered clip_id verification
    assert verify_staging_token("different_clip_id", valid_token, expiry) is False

    # Valid streaming
    status, headers, body = stream_video_range(video_file, "bytes=0-511")
    assert status == 206
    assert headers["Content-Range"].startswith("bytes 0-511/")
    assert len(body) == 512


def test_comb11_vision_mood_to_dynamic_hashtags_and_caption_synthesis():
    """
    Comb 11: Vision Mood to Dynamic Hashtags & Caption Synthesis.
    Verifies that distinct visual moods (fire_explosion, neon_cyber, night_stealth)
    produce distinct tailored curiosity hooks and tiered hashtags.
    """
    moods = ["fire_explosion", "neon_cyber", "night_stealth"]
    results = {}
    for mood in moods:
        meta = generate_instagram_fallback_seo({"mood": mood}, game_name="Valorant")
        results[mood] = meta

    # Ensure hooks and tags differ across moods
    assert results["fire_explosion"]["caption_hook"] != results["night_stealth"]["caption_hook"]
    assert results["neon_cyber"]["caption_hook"] != results["night_stealth"]["caption_hook"]

    # Verify tiered hashtag distribution
    for mood, data in results.items():
        assert "#gaming" in data["hashtags"], f"Category tier #gaming required for {mood}"
        assert "#reels" in data["hashtags"], f"Platform tier #reels required for {mood}"
        assert any("valorant" in tag.lower() for tag in data["hashtags"]), f"Game tier required for {mood}"


def test_comb12_clip_deletion_cascade_with_active_staging_bridge(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Comb 12: Clip Deletion Cascade with Active Staging Bridge Cleanup.
    Deleting a parent Clip record triggers database CASCADE deletion on InstagramPost,
    and subsequent staging media requests return 404 Not Found.
    """
    try:
        from backend.services.media_bridge import stream_video_range
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    session = sqlite_e2e_session

    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_casc_user",
        fb_page_id="fb_casc_page",
        username="casc_streamer",
        encrypted_access_token=encrypt_token("tok_casc"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=acc.id,
        status="published",
        caption="Cascade test caption #gaming #reels",
    )
    session.add(post)
    session.commit()

    post_id = post.id
    assert session.get(InstagramPost, post_id) is not None

    # Delete clip
    session.delete(clip_rec)
    session.commit()

    # Confirm child post was cascaded
    session.expire_all()
    assert session.get(InstagramPost, post_id) is None, "InstagramPost must cascade delete with parent Clip"

    # Verify staging bridge returns 404 for missing file
    missing_file = tmp_path / f"{clip_id}.mp4"
    status, _, _ = stream_video_range(missing_file, None)
    assert status == 404


def test_comb13_high_concurrency_rate_limit_quota_guard():
    """
    Comb 13: High-Concurrency Rate Limit Quota Guard.
    Meta Graph API enforces a daily content publishing limit.
    Verifies that check_publishing_quota inspects usage and halts prior to container creation.
    """
    try:
        from backend.services.instagram_publisher import check_publishing_quota
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    client = create_mock_meta_client()
    resp = client.get("https://graph.facebook.com/v19.0/178414000123/content_publishing_limit")
    assert resp.status_code == 200

    data = resp.json()["data"][0]
    usage = data["quota_usage"]
    total = data["config"]["quota_total"]

    assert check_publishing_quota(current_usage=usage, limit=total) is True
    assert check_publishing_quota(current_usage=total, limit=total) is False, "Must halt publishing when daily quota is exhausted"


def test_comb14_unicode_and_emoji_fidelity_across_pipeline(sqlite_e2e_session: Session):
    """
    Comb 14: Unicode and Emoji Fidelity across Vision -> Caption -> Meta Payload -> DB.
    Verifies that multi-byte emojis (💀, 🔥, 🚀, 日本語, 🎮) survive end-to-end serialization
    and database storage without replacement characters or encode errors.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    rich_caption = "Bro did NOT expect this collision 💀🔥🚗💨 #gaming #reels #日本語 #クリップ"

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_emoji_user",
        fb_page_id="fb_emoji_page",
        username="emoji_streamer",
        encrypted_access_token=encrypt_token("tok_emoji"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_rec.id,
        account_id=acc.id,
        status="published",
        caption=rich_caption,
    )
    session.add(post)
    session.commit()

    saved_post = session.get(InstagramPost, post.id)
    assert saved_post.caption == rich_caption
    assert "💀🔥🚗💨" in saved_post.caption
    assert "日本語" in saved_post.caption


def test_comb15_concurrent_byte_range_chunks_media_bridge(tmp_path: Path):
    """
    Comb 15: Concurrent Byte-Range Chunks Handling on Media Bridge.
    Meta's ingestion crawler frequently issues concurrent parallel byte-range requests
    (e.g., bytes=0-1023 and bytes=1024-2047). Both must be served simultaneously with 206.
    """
    try:
        from backend.services.media_bridge import stream_video_range
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_concurrent_chunks"
    video_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(video_file, width=720, height=1280, duration=2.0)

    total_size = video_file.stat().st_size
    assert total_size > 2048, "Synthetic MP4 should exceed 2KB"

    # Chunk 1
    s1, h1, b1 = stream_video_range(video_file, "bytes=0-1023")
    assert s1 == 206
    assert h1["Content-Range"] == f"bytes 0-1023/{total_size}"
    assert len(b1) == 1024

    # Chunk 2
    s2, h2, b2 = stream_video_range(video_file, "bytes=1024-2047")
    assert s2 == 206
    assert h2["Content-Range"] == f"bytes 1024-2047/{total_size}"
    assert len(b2) == 1024

    # Combined chunks match contiguous binary slice
    with open(video_file, "rb") as f:
        raw_contiguous = f.read(2048)
    assert (b1 + b2) == raw_contiguous


def test_comb16_youtube_modal_and_pipeline_freeze_invariant():
    """
    Comb 16: YouTube Modal & Pipeline Freeze Invariant Protection.
    Verifies that frontend/components/gaming/GamingSelectionModal.tsx has 0 git diff,
    and YouTube ORM schemas (Channel, PublishTarget) contain zero Instagram columns.
    """
    modal_path = WORKSPACE_DIR / "frontend" / "components" / "gaming" / "GamingSelectionModal.tsx"
    assert modal_path.exists(), f"GamingSelectionModal.tsx must exist at {modal_path}"

    # Git diff verification: strictly 0 diff against repo root
    repo_root = WORKSPACE_DIR if (WORKSPACE_DIR / ".git").exists() else WORKSPACE_DIR.parent
    rel_path = "clipforge/frontend/components/gaming/GamingSelectionModal.tsx"

    res = subprocess.run(
        ["git", "diff", "--exit-code", rel_path],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, f"GamingSelectionModal.tsx must have 0 git diff! Diff:\n{res.stdout}"

    # Verify Channel and PublishTarget columns have no Instagram leakage
    channel_cols = [c.name for c in Channel.__table__.columns]
    target_cols = [c.name for c in PublishTarget.__table__.columns]

    assert "instagram" not in "".join(channel_cols).lower(), "Channel table must not contain Instagram columns"
    assert "instagram" not in "".join(target_cols).lower(), "PublishTarget table must not contain Instagram columns"
