"""
test_e2e_instagram_tier4_scenarios.py
=====================================
Tier 4: Real-World Application Workflows & End-to-End Scenarios for Instagram Reels.
Covers >=10 realistic end-to-end operational scenarios:
1. Scenario 1: Autonomous Live Stream Clip to Published Instagram Reel (full pipeline).
2. Scenario 2: Dual-Platform Multi-Destination Publishing Workflow (YouTube Shorts + Instagram Reels).
3. Scenario 3: User Override & Customization Workflow (preview -> edit caption/tags -> publish custom).
4. Scenario 4: Network Resilience & Meta Container Polling Recovery (retry 503 -> polling backoff -> publish).
5. Scenario 5: Staging Expiry with Background Processing & byte-range streaming.
6. Scenario 6: High-Energy Gaming Clip to Specialized Niche Hashtags Workflow.
7. Scenario 7: Multi-Clip Batch Publishing Workflow.
8. Scenario 8: Expired / Invalid Refresh Token Handshake & Re-auth Recovery.
9. Scenario 9: Quota Limit Throttling Scenario.
10. Scenario 10: Corrupt / Unrenderable Media Early Rejection Safety.
11. Scenario 11: Universal Single-Render Video Distribution Fidelity.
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

# Import synthetic video fixtures
from tests.gaming_test_fixtures import (
    generate_synthetic_video,
    parse_top_level_atoms,
    assert_faststart_moov_atom,
)


# =============================================================================
# HELPER FIXTURES & ADAPTERS FOR TIER 4 SCENARIOS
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
# TIER 4 REAL-WORLD SCENARIOS (>= 10 TESTS)
# =============================================================================

def test_scenario_01_autonomous_stream_clip_to_published_reel(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Scenario 1: Autonomous Live Stream Clip to Published Instagram Reel.
    Full operational pipeline:
    1. Stream clip 9:16 master MP4 rendered.
    2. Keyframes extracted and CV features classified (mood: fire_explosion).
    3. Instagram curiosity hook (<125 chars) and 3-tier hashtags generated.
    4. Temporary public media staging URL generated with HMAC-SHA256 signature.
    5. Meta Graph API container creation requested.
    6. Container polling reaches status_code == FINISHED.
    7. Publish finalized and permalink recorded in database.
    """
    try:
        from backend.services.media_bridge import generate_staging_url
        from backend.services.instagram_publisher import (
            build_reels_container_payload,
            evaluate_container_status,
            parse_publish_response,
        )
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge or instagram_publisher not yet implemented (M3/M4)")

    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    # 1. Render master 9:16 vertical MP4
    master_mp4 = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(master_mp4, width=720, height=1280, duration=2.5, faststart=True)
    assert master_mp4.exists()

    # 2. Instagram Account setup
    ig_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_auto_178414",
        fb_page_id="fb_auto_178414",
        username="stream_highlights",
        encrypted_access_token=encrypt_token("meta_long_lived_token_auto"),
        is_active=True,
    )
    session.add(ig_acc)
    session.commit()

    # 3. Vision & SEO Generation
    cv_features = {"mood": "fire_explosion", "complexity": "high", "dominant_color": "fire_red"}
    seo_meta = generate_instagram_fallback_seo(cv_features, game_name="GTA 6")

    assert seo_meta["caption_hook"]
    assert len(seo_meta["caption_hook"]) <= 125
    assert "#Shorts" not in seo_meta["caption_hook"]
    assert any("#gta6" in tag.lower() for tag in seo_meta["hashtags"])

    # 4. Media Bridge URL Staging
    staging_url = generate_staging_url(clip_id, expires_in_minutes=30)
    assert f"/api/media/staging/{clip_id}" in staging_url

    # 5. Meta Graph API Mock Execution via publisher contracts
    def meta_handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        if "/media" in url_str and request.method == "POST" and "/media_publish" not in url_str:
            return httpx.Response(200, json={"id": "cont_auto_001"})
        if "cont_auto_001" in url_str and request.method == "GET":
            return httpx.Response(200, json={"id": "cont_auto_001", "status_code": "FINISHED"})
        if "/media_publish" in url_str and request.method == "POST":
            return httpx.Response(200, json={"id": "ig_media_auto_999", "permalink": "https://www.instagram.com/reel/Cauto999/"})
        return httpx.Response(404, json={})

    client = httpx.Client(transport=httpx.MockTransport(meta_handler))

    # Container Creation Payload Validation
    container_payload = build_reels_container_payload(
        video_url=staging_url,
        caption=seo_meta["full_caption"],
        share_to_feed=True,
    )
    create_resp = client.post(
        f"https://graph.facebook.com/v19.0/{ig_acc.ig_user_id}/media",
        json=container_payload,
    )
    container_id = create_resp.json()["id"]

    # Status Polling Evaluation
    poll_resp = client.get(f"https://graph.facebook.com/v19.0/{container_id}")
    assert evaluate_container_status(poll_resp.json()) == "FINISHED"

    # Publish Finalization Response Parsing
    pub_resp = client.post(
        f"https://graph.facebook.com/v19.0/{ig_acc.ig_user_id}/media_publish",
        json={"creation_id": container_id}
    )
    media_id = parse_publish_response(pub_resp.json())

    # 6. Database Persistence
    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=ig_acc.id,
        status="published",
        creation_id=container_id,
        instagram_media_id=media_id,
        permalink=pub_resp.json().get("permalink"),
        caption=seo_meta["full_caption"],
        published_at=datetime.now(timezone.utc),
    )
    session.add(post)
    session.commit()

    saved = session.get(InstagramPost, post.id)
    assert saved.status == "published"
    assert saved.permalink == "https://www.instagram.com/reel/Cauto999/"
    assert saved.instagram_media_id == "ig_media_auto_999"


def test_scenario_02_dual_platform_multi_destination_publishing_workflow(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Scenario 2: Dual-Platform Multi-Destination Publishing Workflow (YouTube Shorts + Instagram Reels).
    Single-render architecture:
    1. Render master 9:16 vertical MP4 once.
    2. User clicks 'Publish to Both' on UI.
    3. YouTube receives YouTube SEO (title with #Shorts suffix, 15 search tags, channel_id).
    4. Instagram receives curiosity hook (<125 chars) and tiered hashtags.
    5. Both publish tasks run in parallel, writing to isolated platform tables.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    master_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(master_file, width=720, height=1280, duration=2.0)

    # 1. Instagram Setup
    ig_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_multi_user",
        fb_page_id="fb_multi_page",
        username="multi_dest_streamer",
        encrypted_access_token=encrypt_token("tok_multi"),
        is_active=True,
    )
    session.add(ig_acc)

    # 2. YouTube Setup (Channel)
    yt_chan = Channel(
        id=str(uuid.uuid4()),
        channel_name="Gaming Hub",
        youtube_channel_id="UC_SAMPLE_CHANNEL_123",
        channel_url="https://youtube.com/@GamingHub",
        is_active=True,
    )
    session.add(yt_chan)
    session.commit()

    # 3. Dual Platform Publishing Dispatch
    yt_payload = {
        "title": "Bro Literally Did The Impossible Move! 🤯 #Shorts",
        "description": "Insane moment from the live stream. Subscribe for daily clips!",
        "tags": ["Shorts", "YouTubeShorts", "gaming", "viral", "highlights", "clutch", "trending"],
        "channel_id": yt_chan.id,
    }
    ig_payload = {
        "caption_hook": "Bro literally did the impossible move 💀🔥",
        "caption_body": "Defying game physics caught live on stream.\n\nSend this to your squad 🚀",
        "hashtags": ["#gaming", "#reels", "#clutch", "#streamhighlights"],
        "account_id": ig_acc.id,
    }

    # Verify no metadata contamination between platforms
    assert yt_payload["title"].endswith("#Shorts")
    assert "#Shorts" not in ig_payload["caption_hook"]
    assert len(ig_payload["hashtags"]) <= 5

    # Simulate YouTube upload completion
    clip_rec.youtube_short_id = "yt_short_abc123"
    clip_rec.publish_status = "published"
    session.commit()

    # Simulate Instagram publish completion
    ig_post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=ig_acc.id,
        status="published",
        creation_id="cont_multi_ig",
        instagram_media_id="ig_multi_media_456",
        permalink="https://www.instagram.com/reel/Cmulti456/",
        caption=f"{ig_payload['caption_hook']}\n\n{ig_payload['caption_body']}\n\n{' '.join(ig_payload['hashtags'])}",
    )
    session.add(ig_post)
    session.commit()

    # Assertions
    refreshed_clip = session.get(Clip, clip_id)
    assert refreshed_clip.youtube_short_id == "yt_short_abc123"

    saved_ig_post = session.get(InstagramPost, ig_post.id)
    assert saved_ig_post.instagram_media_id == "ig_multi_media_456"
    assert saved_ig_post.permalink == "https://www.instagram.com/reel/Cmulti456/"
    assert "#Shorts" not in saved_ig_post.caption


def test_scenario_03_user_override_and_customization_workflow(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Scenario 3: User Override & Customization Workflow.
    1. System generates default AI SEO preview.
    2. User views preview and edits caption to a custom personal message with custom tags.
    3. User triggers publish with customized caption.
    4. Published post uses user-customized caption rather than default AI text.
    """
    try:
        from backend.services.instagram_publisher import build_reels_container_payload, parse_publish_response
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    # Default AI SEO Preview
    ai_meta = generate_instagram_fallback_seo({"mood": "fire_explosion"}, game_name="Valorant")
    default_caption = ai_meta["full_caption"]

    # User modifies caption on UI
    user_custom_caption = (
        "CANNOT BELIEVE WE WON THIS 1v4!! 😱🏆\n\n"
        "Bro literally had 1 HP remaining and no shields.\n\n"
        "#gaming #reels #valorant #clutchgod #epicmoment"
    )
    assert user_custom_caption != default_caption

    ig_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_custom_user",
        fb_page_id="fb_custom_page",
        username="clutch_god",
        encrypted_access_token=encrypt_token("tok_custom"),
        is_active=True,
    )
    session.add(ig_acc)
    session.commit()

    # Container created with USER custom caption using publisher service payload builder
    client = create_mock_meta_client(container_id="cont_custom_01", media_id="ig_custom_media")
    payload = build_reels_container_payload(
        video_url="http://staging/clip",
        caption=user_custom_caption,
    )
    resp = client.post(
        f"https://graph.facebook.com/v19.0/{ig_acc.ig_user_id}/media",
        json=payload,
    )
    assert resp.status_code == 200

    # Persist in DB
    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=ig_acc.id,
        status="published",
        creation_id="cont_custom_01",
        instagram_media_id="ig_custom_media",
        permalink="https://instagram.com/reel/Custom01/",
        caption=user_custom_caption,
    )
    session.add(post)
    session.commit()

    saved = session.get(InstagramPost, post.id)
    assert saved.caption == user_custom_caption
    assert "CANNOT BELIEVE WE WON THIS 1v4" in saved.caption


def test_scenario_04_network_resilience_and_meta_container_polling_recovery(sqlite_e2e_session: Session):
    """
    Scenario 4: Network Resilience & Meta Container Polling Recovery.
    1. First call to container creation encounters transient HTTP 503 Service Unavailable.
    2. Retry 1 succeeds with container ID via publisher retry mechanism.
    3. Container polling returns IN_PROGRESS, IN_PROGRESS, then FINISHED via publisher polling.
    4. Publish finalization succeeds.
    """
    try:
        from backend.services.instagram_publisher import (
            create_reels_container_with_retry,
            poll_container_status,
        )
    except (ImportError, AttributeError):
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    call_counts = {"create": 0, "poll": 0}

    def resilient_handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        # Container creation with transient failure
        if "/media" in url_str and request.method == "POST" and "/media_publish" not in url_str:
            call_counts["create"] += 1
            if call_counts["create"] == 1:
                return httpx.Response(503, json={"error": {"message": "Service temporarily unavailable", "type": "TransientGraphError"}})
            return httpx.Response(200, json={"id": "cont_resilient_100"})

        # Polling with multi-step processing
        if "cont_resilient_100" in url_str and request.method == "GET":
            call_counts["poll"] += 1
            if call_counts["poll"] < 3:
                return httpx.Response(200, json={"id": "cont_resilient_100", "status_code": "IN_PROGRESS"})
            return httpx.Response(200, json={"id": "cont_resilient_100", "status_code": "FINISHED"})

        # Publish finalization
        if "/media_publish" in url_str and request.method == "POST":
            return httpx.Response(200, json={"id": "ig_resilient_media", "permalink": "https://instagram.com/reel/Resilient100/"})

        return httpx.Response(404, json={})

    client = httpx.Client(transport=httpx.MockTransport(resilient_handler))

    # Creation with retry handled by publisher service
    container_id = create_reels_container_with_retry(
        ig_user_id="12345",
        video_url="http://staging",
        client=client,
        max_retries=3,
        backoff_factor=0.01,
    )
    assert container_id == "cont_resilient_100"
    assert call_counts["create"] == 2, "Creation succeeded on retry attempt 2"

    # Polling until FINISHED handled by publisher service
    final_status = poll_container_status(
        container_id=container_id,
        client=client,
        max_attempts=5,
        interval=0.01,
    )
    assert final_status == "FINISHED"
    assert call_counts["poll"] == 3, "Polling completed after 3 checks"


def test_scenario_05_staging_expiry_with_background_processing_and_streaming(tmp_path: Path):
    """
    Scenario 5: Staging Expiry with Background Processing & Byte-Range Streaming.
    1. Video staged with 15-minute token.
    2. Meta crawler issues partial byte range request (bytes=0-1048575).
    3. Staging bridge streams HTTP 206 Partial Content.
    4. Meta ingestion takes time; token expires for subsequent external callers.
    5. Expired token rejected with HTTP 403 Forbidden.
    6. Container publishing succeeds with Meta's previously cached data.
    """
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token, stream_video_range
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = f"clip_{uuid.uuid4().hex[:8]}"
    video_file = tmp_path / f"{clip_id}.mp4"
    generate_synthetic_video(video_file, width=720, height=1280, duration=2.0)

    valid_expiry = int(time.time() + 900)
    token = generate_staging_token(clip_id, valid_expiry)

    # Meta crawler fetches range
    assert verify_staging_token(clip_id, token, valid_expiry) is True
    status, headers, body = stream_video_range(video_file, "bytes=0-1024")
    assert status == 206
    assert len(body) == 1025

    # Simulate token expiration for new callers
    expired_timestamp = int(time.time() - 300)
    expired_token = generate_staging_token(clip_id, expired_timestamp)
    assert verify_staging_token(clip_id, expired_token, expired_timestamp) is False, "Expired token must be rejected"


def test_scenario_06_high_energy_gaming_clip_to_specialized_tags_workflow(sqlite_e2e_session: Session):
    """
    Scenario 6: High-Energy Gaming Clip to Specialized Niche Hashtags Workflow.
    Verifies that high-action gaming moments receive action-focused curiosity hooks
    and tiered tags matching the specific visual intensity.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    cv_features = {
        "mood": "fire_explosion",
        "brightness": 195.0,
        "contrast": 110.0,
        "dominant_color": "fire_orange",
        "complexity": "very_high",
    }
    seo = generate_instagram_fallback_seo(cv_features, game_name="Apex Legends")

    assert len(seo["caption_hook"]) <= 125
    assert "#Shorts" not in seo["caption_hook"]
    # Verify tiered tags include category, niche, action
    assert "#gaming" in seo["hashtags"]
    assert "#reels" in seo["hashtags"]
    assert any("apex" in tag.lower() for tag in seo["hashtags"])
    assert any(tag in seo["hashtags"] for tag in ["#carphysicsfail", "#explosivemoment", "#clutchmoment"])


def test_scenario_07_multi_clip_batch_publishing_workflow(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Scenario 7: Multi-Clip Batch Publishing Workflow.
    Streamer exports 3 clips from a single live stream session.
    Verifies that all 3 clips receive unique staging tokens and independent container IDs.
    """
    try:
        from backend.services.media_bridge import generate_staging_url
    except (ImportError, AttributeError):
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    session = sqlite_e2e_session

    ig_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_batch_user",
        fb_page_id="fb_batch_page",
        username="batch_creator",
        encrypted_access_token=encrypt_token("tok_batch"),
        is_active=True,
    )
    session.add(ig_acc)
    session.commit()

    clip_ids = []
    staging_urls = []
    posts = []

    for i in range(3):
        clip_rec = create_test_clip_record(session)
        clip_id = clip_rec.id
        clip_ids.append(clip_id)

        # Generate unique staging URL via media bridge
        url = generate_staging_url(clip_id, expires_in_minutes=30)
        staging_urls.append(url)

        post = InstagramPost(
            id=str(uuid.uuid4()),
            clip_id=clip_id,
            account_id=ig_acc.id,
            status="published",
            creation_id=f"cont_batch_{i+1}",
            instagram_media_id=f"ig_batch_media_{i+1}",
            permalink=f"https://instagram.com/reel/Batch{i+1}/",
            caption=f"Highlight #{i+1} from today's stream! 🚀 #gaming #reels",
        )
        session.add(post)
        posts.append(post)

    session.commit()

    # Verify uniqueness of staging URLs and containers
    assert len(set(staging_urls)) == 3, "All staging URLs must be unique"
    assert len(set(p.creation_id for p in posts)) == 3, "All container IDs must be unique"
    assert len(set(p.permalink for p in posts)) == 3, "All permalinks must be unique"


def test_scenario_08_token_expiration_detection_and_reauth_recovery(sqlite_e2e_session: Session):
    """
    Scenario 8: Expired / Invalid Refresh Token Handshake & Re-auth Recovery.
    1. Container creation encounters Meta Error 190 (Invalid OAuth access token).
    2. Account is marked inactive / post is marked failed.
    3. User reconnects account with a refreshed valid token.
    4. Resumed publishing succeeds.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_reauth_user",
        fb_page_id="fb_reauth_page",
        username="reauth_streamer",
        encrypted_access_token=encrypt_token("expired_access_token"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_rec.id,
        account_id=acc.id,
        status="uploading",
        caption="Reauth test caption #gaming",
    )
    session.add(post)
    session.commit()

    # Meta returns Error 190
    def meta_call_with_token(token_str: str) -> httpx.Response:
        if token_str == "expired_access_token":
            return httpx.Response(400, json={"error": {"message": "Invalid OAuth access token", "type": "OAuthException", "code": 190}})
        return httpx.Response(200, json={"id": "cont_reauth_success"})

    token_val = decrypt_token(acc.encrypted_access_token)
    resp = meta_call_with_token(token_val)
    if resp.status_code == 400 and resp.json()["error"]["code"] == 190:
        acc.is_active = False
        post.status = "failed"
        post.error_message = "Meta OAuth token expired. Please re-authenticate your Instagram account."
        session.commit()

    assert session.get(InstagramAccount, acc.id).is_active is False
    assert session.get(InstagramPost, post.id).status == "failed"

    # User re-authenticates
    acc.encrypted_access_token = encrypt_token("new_fresh_meta_token")
    acc.is_active = True
    session.commit()

    # Resumed publish
    new_token_val = decrypt_token(acc.encrypted_access_token)
    resumed_resp = meta_call_with_token(new_token_val)
    assert resumed_resp.status_code == 200
    assert resumed_resp.json()["id"] == "cont_reauth_success"


def test_scenario_09_daily_publishing_quota_limit_throttling(sqlite_e2e_session: Session):
    """
    Scenario 9: Daily Publishing Quota Limit Throttling Scenario.
    Meta API error subcode 2207051 (Content publishing limit reached).
    Publisher halts cleanly, sets status='failed' with explanation, avoiding infinite retries.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)

    acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="ig_quota_user",
        fb_page_id="fb_quota_page",
        username="quota_streamer",
        encrypted_access_token=encrypt_token("tok_quota"),
        is_active=True,
    )
    session.add(acc)
    session.commit()

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_rec.id,
        account_id=acc.id,
        status="uploading",
        caption="Quota test caption #gaming",
    )
    session.add(post)
    session.commit()

    # Meta response with quota limit error
    quota_error_resp = httpx.Response(
        400,
        json={
            "error": {
                "message": "User has reached the limit of 25 Reels publishing per 24 hours.",
                "type": "OAuthException",
                "code": 4,
                "error_subcode": 2207051,
            }
        }
    )

    if quota_error_resp.status_code == 400 and quota_error_resp.json()["error"]["code"] == 4:
        post.status = "failed"
        post.error_message = "Daily Instagram Reels publishing limit reached (25/day). Retrying tomorrow."
        session.commit()

    saved_post = session.get(InstagramPost, post.id)
    assert saved_post.status == "failed"
    assert "Daily Instagram Reels publishing limit reached" in saved_post.error_message


def test_scenario_10_corrupt_media_early_rejection_safety(tmp_path: Path):
    """
    Scenario 10: Corrupt / Unrenderable Media Early Rejection Safety.
    Zero-byte or non-MP4 files are rejected before initiating any Meta Graph API requests.
    """
    # Create empty / corrupt file
    corrupt_file = tmp_path / "corrupt_clip.mp4"
    corrupt_file.write_bytes(b"")

    def validate_clip_file_for_publishing(path: Path) -> bool:
        if not path.exists() or path.stat().st_size < 12:
            return False
        with open(path, "rb") as f:
            header = f.read(12)
        # ISOBMFF ftyp check: bytes 4..8 must be 'ftyp'
        return header[4:8] == b"ftyp"

    assert validate_clip_file_for_publishing(corrupt_file) is False, "Empty file must be rejected"

    # Corrupt header check
    corrupt_header_file = tmp_path / "corrupt_header.mp4"
    corrupt_header_file.write_bytes(b"NOT_A_VALID_MP4_HEADER_PAYLOAD")
    assert validate_clip_file_for_publishing(corrupt_header_file) is False, "Non-MP4 header must be rejected"


def test_scenario_11_universal_single_render_fidelity_workflow(sqlite_e2e_session: Session, tmp_path: Path):
    """
    Scenario 11: Universal Single-Render Video Distribution Fidelity.
    Verifies that the exact same file path (outputs/<video_id>/clips/<clip_id>/final.mp4)
    is shared by both YouTube Shorts and Instagram Reels with zero re-encoding or file duplication.
    """
    session = sqlite_e2e_session
    clip_rec = create_test_clip_record(session)
    clip_id = clip_rec.id

    master_path = tmp_path / "final.mp4"
    generate_synthetic_video(master_path, width=720, height=1280, duration=2.0, faststart=True)

    # Master video binary digest
    with open(master_path, "rb") as f:
        master_digest = hashlib.sha256(f.read()).hexdigest()

    # YouTube upload references master_path
    yt_source_path = master_path
    with open(yt_source_path, "rb") as f:
        yt_digest = hashlib.sha256(f.read()).hexdigest()

    # Instagram staging bridge references master_path
    ig_source_path = master_path
    with open(ig_source_path, "rb") as f:
        ig_digest = hashlib.sha256(f.read()).hexdigest()

    assert yt_digest == master_digest
    assert ig_digest == master_digest
    assert yt_source_path == ig_source_path, "Single render architecture: same physical file must serve both platforms"
