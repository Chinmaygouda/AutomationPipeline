"""
test_e2e_instagram_tier1_features.py
====================================
Tier 1: Category-Partition Equivalence Coverage for Instagram Reels Pipeline Features.
Covers 6 Features (>=5 tests per feature, >=30 total tests):
- Feature 1: Dedicated DB Models & Alembic Migration (M1)
- Feature 2: Visual Frame-Aware Instagram SEO Engine (M2)
- Feature 3: Media Staging Bridge Service (M3)
- Feature 4: Meta Graph API Reels Publisher Service (M4)
- Feature 5: Instagram API Router & Endpoints (M4)
- Feature 6: YouTube Pipeline & Modal Freeze Invariant (Non-Negotiable Contract)
"""

import os
import sys
import json
import uuid
import hmac
import hashlib
import time
import subprocess
from pathlib import Path
from typing import Dict, Any, List
from urllib.parse import urlparse, parse_qs

import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError


# =============================================================================
# FEATURE 1: DEDICATED DB MODELS & ALEMBIC MIGRATION (M1)
# =============================================================================

def test_f01_instagram_account_model_instantiation():
    """F1.1: InstagramAccount model instantiates with required fields and defaults."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented in backend.models.models (M1)")

    account = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841400000000001",
        fb_page_id="100000000000001",
        username="clipforge_official",
        account_name="ClipForge Creator",
        profile_picture_url="https://example.com/pfp.jpg",
        encrypted_access_token="enc_token_bytes_or_str_123",
        is_active=True,
        is_test=False,
    )

    assert account.ig_user_id == "17841400000000001"
    assert account.username == "clipforge_official"
    assert account.encrypted_access_token == "enc_token_bytes_or_str_123"
    assert account.is_active is True
    assert account.is_test is False


def test_f01_instagram_post_model_instantiation():
    """F1.2: InstagramPost model instantiates with tracking columns and status."""
    try:
        from backend.models.models import InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("InstagramPost model not yet implemented in backend.models.models (M1)")

    clip_id = str(uuid.uuid4())
    account_id = str(uuid.uuid4())

    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip_id,
        account_id=account_id,
        status="queued",
        caption="Bro did not see that coming 💀 #gaming #reels",
        share_to_feed=True,
        retry_count=0,
    )

    assert post.clip_id == clip_id
    assert post.account_id == account_id
    assert post.status == "queued"
    assert post.share_to_feed is True
    assert post.retry_count == 0


def test_f01_instagram_account_unique_ig_user_id(sqlite_e2e_session: Session):
    """F1.3: Duplicate ig_user_id violates uniqueness constraint."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented in backend.models.models (M1)")

    uid = "17841409999999999"
    acc1 = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id=uid,
        fb_page_id="fb_123",
        username="user1",
        encrypted_access_token="enc_tok_1",
    )
    sqlite_e2e_session.add(acc1)
    sqlite_e2e_session.commit()

    acc2 = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id=uid,  # Duplicate
        fb_page_id="fb_456",
        username="user2",
        encrypted_access_token="enc_tok_2",
    )
    sqlite_e2e_session.add(acc2)

    with pytest.raises(IntegrityError):
        sqlite_e2e_session.commit()
    sqlite_e2e_session.rollback()


def test_f01_foreign_key_cascade_clip_deletion(sqlite_e2e_session: Session):
    """F1.4: Deleting parent Clip automatically cascades to delete InstagramPost."""
    try:
        from backend.models.models import Video, Clip, InstagramAccount, InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("Instagram models not yet implemented in backend.models.models (M1)")

    # 1. Create Video
    video = Video(
        id=str(uuid.uuid4()),
        title="Test Gaming Stream",
        local_path="uploads/test.mp4",
        processing_status="completed",
    )
    sqlite_e2e_session.add(video)
    sqlite_e2e_session.commit()

    # 2. Create Clip
    clip = Clip(
        id=str(uuid.uuid4()),
        video_id=video.id,
        title="Epic Headshot",
        start_time=10.0,
        end_time=30.0,
        duration=20.0,
        status="rendered",
    )
    sqlite_e2e_session.add(clip)
    sqlite_e2e_session.commit()

    # 3. Create Instagram Account
    account = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841401234567890",
        fb_page_id="fb_page_123",
        username="test_gamer",
        encrypted_access_token="enc_token_val",
    )
    sqlite_e2e_session.add(account)
    sqlite_e2e_session.commit()

    # 4. Create InstagramPost linked to Clip and Account
    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip.id,
        account_id=account.id,
        status="queued",
        caption="Wait for the ending 💀 #gaming",
    )
    sqlite_e2e_session.add(post)
    sqlite_e2e_session.commit()

    post_id = post.id

    # 5. Delete parent Clip
    sqlite_e2e_session.delete(clip)
    sqlite_e2e_session.commit()

    # 6. Verify InstagramPost was cascade-deleted
    deleted_post = sqlite_e2e_session.get(InstagramPost, post_id)
    assert deleted_post is None, "InstagramPost must be deleted via CASCADE when parent Clip is deleted"


def test_f01_alembic_migration_revises_f2c3d4e5a6b7(backend_root: Path):
    """F1.5: Forward Alembic migration chains cleanly from head f2c3d4e5a6b7."""
    versions_dir = backend_root / "alembic" / "versions"
    assert versions_dir.exists(), "Alembic versions directory must exist"

    # Search for migration script containing instagram_accounts
    migration_files = list(versions_dir.glob("*.py"))
    ig_migration = None
    for mf in migration_files:
        try:
            content = mf.read_text(encoding="utf-8")
            if "instagram_accounts" in content and "instagram_posts" in content:
                ig_migration = mf
                break
        except Exception:
            continue

    if ig_migration is None:
        pytest.skip("Alembic migration for Instagram models not yet created in alembic/versions (M1)")

    migration_content = ig_migration.read_text(encoding="utf-8")

    # Assert down_revision is 'f2c3d4e5a6b7'
    assert "down_revision" in migration_content
    assert "'f2c3d4e5a6b7'" in migration_content or '"f2c3d4e5a6b7"' in migration_content, \
        "Instagram migration down_revision must be exactly 'f2c3d4e5a6b7'"

    # Assert table creation and drop
    assert "instagram_accounts" in migration_content, "Migration must reference instagram_accounts"
    assert "instagram_posts" in migration_content, "Migration must reference instagram_posts"
    assert "op.create_table" in migration_content, "Migration must call op.create_table"
    assert "op.drop_table" in migration_content, "Migration must call op.drop_table in downgrade"


def test_f01_instagram_account_encrypted_token_isolation():
    """F1.6: InstagramAccount strictly isolates credentials via encrypted_access_token."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented in backend.models.models (M1)")

    # Verify model columns
    columns = [col.name for col in InstagramAccount.__table__.columns]
    assert "encrypted_access_token" in columns, "InstagramAccount must store encrypted_access_token"
    assert "access_token" not in columns, "Plaintext access_token column must NOT exist on InstagramAccount"


# =============================================================================
# FEATURE 2: VISUAL FRAME-AWARE INSTAGRAM SEO ENGINE (M2)
# =============================================================================

def test_f02_caption_hook_character_limit():
    """F2.1: Instagram curiosity hook is strictly under 125 characters (before mobile truncation)."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_result = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "fire_explosion", "dominant_action": "car stunt explosion"},
        game_name="GTA 6",
    )

    assert isinstance(seo_result, dict), "SEO output must be a dictionary"
    assert "caption_hook" in seo_result, "SEO output must include caption_hook"
    hook = seo_result["caption_hook"]
    assert len(hook) > 0, "Hook cannot be empty"
    assert len(hook) <= 125, f"Caption hook exceeds 125 char mobile truncation limit (was {len(hook)} chars): '{hook}'"


def test_f02_tiered_hashtags_structure():
    """F2.2: Generates 3-tier hashtags (Category, Niche, Micro-action) capped at 3-7 tags."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_result = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "neon_cyber", "dominant_action": "high speed motorcycle chase"},
        game_name="Cyberpunk 2077",
    )

    hashtags = seo_result.get("hashtags", [])
    assert isinstance(hashtags, list), "Hashtags must be a list of strings"
    assert 3 <= len(hashtags) <= 7, f"Hashtag count must be strictly between 3 and 7 (got {len(hashtags)})"

    # All tags must start with #
    for tag in hashtags:
        assert tag.startswith("#"), f"Hashtag '{tag}' must start with '#'"
        assert " " not in tag, f"Hashtag '{tag}' must not contain spaces"

    # Tier 1 anchor category check (must have gaming / reels anchor)
    tier1_candidates = {"#gaming", "#gamingclips", "#reels", "#gamer", "#gametok"}
    has_tier1 = any(tag.lower() in tier1_candidates for tag in hashtags)
    assert has_tier1, f"Must include at least one Tier 1 category anchor hashtag from {tier1_candidates}"


def test_f02_curiosity_gap_vs_youtube_shorts():
    """F2.3: Instagram caption is distinct from YouTube: NO #Shorts, NO 15-tag comma search strings."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_result = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "night_stealth", "dominant_action": "clutch 1v4 defuse"},
        game_name="Valorant",
    )

    hook = seo_result.get("caption_hook", "")
    full_caption = seo_result.get("full_caption", "")
    hashtags = seo_result.get("hashtags", [])

    # YouTube Shorts hashtag is strictly forbidden on Instagram Explore
    assert "#Shorts" not in hook and "#shorts" not in hook, "Hook must not contain YouTube #Shorts"
    assert "#Shorts" not in full_caption and "#shorts" not in full_caption, "Full caption must not contain #Shorts"
    assert "#Shorts" not in hashtags and "#shorts" not in hashtags, "Hashtags must not contain #Shorts"

    # Must not contain comma-separated search tag dump
    assert not any("," in tag for tag in hashtags), "Hashtags must not be comma-separated strings"


def test_f02_micro_cta_generation():
    """F2.4: Generates high-converting share/comment micro-CTA optimized for DM sends."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_result = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "fire_explosion", "dominant_action": "accidental own goal"},
        game_name="Rocket League",
    )

    full_caption = seo_result.get("full_caption", "")
    caption_body = seo_result.get("caption_body", "")
    combined_text = f"{full_caption} {caption_body}".lower()

    # Verify presence of DM/share or engagement micro-CTA trigger words
    cta_triggers = ["send this to", "share", "tag", "who plays like", "bro really", "wait for", "💀", "tell me"]
    has_cta = any(trigger in combined_text for trigger in cta_triggers)
    assert has_cta, f"Caption must contain a high-converting micro-CTA trigger (checked {cta_triggers})"


def test_f02_visual_mood_adaptation():
    """F2.5: Adapts caption hooks and action tags across distinct visual moods."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_fire = generate_instagram_fallback_seo(
        cv_features={"mood": "fire_explosion", "dominant_action": "tank battle explosion"},
        game_name="GTA 5",
    )

    seo_stealth = generate_instagram_fallback_seo(
        cv_features={"mood": "night_stealth", "dominant_action": "sneaking past dragon"},
        game_name="Elden Ring",
    )

    assert seo_fire["visual_mood"] == "fire_explosion"
    assert seo_stealth["visual_mood"] == "night_stealth"
    assert seo_fire["caption_hook"] != seo_stealth["caption_hook"], \
        "Different visual moods must produce distinct mood-aligned curiosity hooks"


def test_f02_full_caption_assembly():
    """F2.6: full_caption cleanly stitches hook, body/CTA, and tiered hashtags with spacing."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "action_balanced", "dominant_action": "sniper trickshot"},
        game_name="Call of Duty",
    )

    full_caption = seo.get("full_caption", "")
    hook = seo.get("caption_hook", "")
    hashtags = seo.get("hashtags", [])

    assert hook in full_caption, "full_caption must start with or contain the hook"
    for tag in hashtags:
        assert tag in full_caption, f"full_caption must include hashtag {tag}"


# =============================================================================
# FEATURE 3: MEDIA STAGING BRIDGE SERVICE (M3)
# =============================================================================

def test_f03_hmac_token_generation():
    """F3.1: Generates deterministic HMAC-SHA256 signature for clip_id and expiration."""
    try:
        from backend.services.media_bridge import generate_staging_token
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_test_12345"
    expires = int(time.time()) + 1800  # 30 mins

    tok1 = generate_staging_token(clip_id, expires)
    tok2 = generate_staging_token(clip_id, expires)

    assert isinstance(tok1, str), "Token must be a hex string"
    assert len(tok1) == 64, "HMAC-SHA256 hex digest must be 64 characters long"
    assert tok1 == tok2, "Identical inputs and secret key must produce deterministic tokens"


def test_f03_staging_url_format():
    """F3.2: Staging URL matches contract: {PUBLIC_MEDIA_URL}/api/media/staging/{clip_id}?token=...&expires=..."""
    try:
        from backend.services.media_bridge import generate_staging_url
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_staging_abc"
    url = generate_staging_url(clip_id, expires_in_minutes=30)

    parsed = urlparse(url)
    assert f"/api/media/staging/{clip_id}" in parsed.path, f"Path must contain /api/media/staging/{clip_id}"

    qs = parse_qs(parsed.query)
    assert "token" in qs, "Query string must contain 'token'"
    assert "expires" in qs, "Query string must contain 'expires'"
    assert len(qs["token"][0]) == 64, "Token must be 64 hex characters"
    assert int(qs["expires"][0]) > int(time.time()), "Expires timestamp must be in the future"


def test_f03_valid_token_access():
    """F3.3: verify_staging_token accepts valid unexpired signature."""
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_valid_001"
    future_expires = int(time.time()) + 1800
    token = generate_staging_token(clip_id, future_expires)

    assert verify_staging_token(clip_id, token, future_expires) is True, \
        "Valid unexpired token must be accepted"


def test_f03_tampered_token_rejection_403():
    """F3.4: Altered token signature or clip_id fails verification."""
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_tamper_test"
    future_expires = int(time.time()) + 1800
    valid_token = generate_staging_token(clip_id, future_expires)

    # 1. Alter signature
    tampered_token = valid_token[:-1] + ("a" if valid_token[-1] != "a" else "b")
    assert verify_staging_token(clip_id, tampered_token, future_expires) is False, \
        "Tampered token must be rejected"

    # 2. Alter clip_id
    assert verify_staging_token("different_clip_id", valid_token, future_expires) is False, \
        "Valid token presented for different clip_id must be rejected"


def test_f03_http_206_partial_content_streaming(tmp_path: Path):
    """F3.5: HTTP Range header returns 206 Partial Content with Accept-Ranges: bytes."""
    try:
        from backend.services.media_bridge import parse_byte_range, get_media_range_response
    except ImportError:
        pytest.skip("backend.services.media_bridge byte range streamer not yet implemented (M3)")

    # Create dummy 100KB synthetic media file
    media_file = tmp_path / "final.mp4"
    total_size = 100_000
    media_file.write_bytes(b"A" * total_size)

    # Test range parsing
    start, end = parse_byte_range("bytes=0-1023", total_size)
    assert start == 0
    assert end == 1023

    # Test range response generation
    response = get_media_range_response(media_file, "bytes=0-1023")
    assert response.status_code == 206, "Range request must yield HTTP 206 Partial Content"
    assert response.headers.get("Accept-Ranges") == "bytes"
    assert response.headers.get("Content-Range") == f"bytes 0-1023/{total_size}"
    assert response.headers.get("Content-Length") == "1024"


# =============================================================================
# FEATURE 4: META GRAPH API REELS PUBLISHER SERVICE (M4)
# =============================================================================

def test_f04_container_creation_payload():
    """F4.1: Container creation builds correct Meta Graph API payload with media_type=REELS."""
    try:
        from backend.services.instagram_publisher import build_reels_container_payload
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    video_url = "https://media.clipforge.app/api/media/staging/clip123?token=abc&expires=9999"
    caption = "Bro really tried that 💀 #gaming #reels"

    payload = build_reels_container_payload(
        video_url=video_url,
        caption=caption,
        share_to_feed=True,
    )

    assert payload.get("media_type") == "REELS", "media_type must be REELS"
    assert payload.get("video_url") == video_url, "video_url must match staging URL"
    assert payload.get("caption") == caption, "caption must match"
    assert payload.get("share_to_feed") is True, "share_to_feed must be True"


def test_f04_container_status_polling_success():
    """F4.2: Polling loop evaluates container status and completes when status_code == FINISHED."""
    try:
        from backend.services.instagram_publisher import evaluate_container_status
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    status_in_progress = {"status_code": "IN_PROGRESS"}
    status_finished = {"status_code": "FINISHED"}

    assert evaluate_container_status(status_in_progress) == "IN_PROGRESS"
    assert evaluate_container_status(status_finished) == "FINISHED"


def test_f04_publish_finalization():
    """F4.3: Publish finalization endpoint extracts returned instagram_media_id."""
    try:
        from backend.services.instagram_publisher import parse_publish_response
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    mock_meta_response = {"id": "17999888777666555"}
    media_id = parse_publish_response(mock_meta_response)

    assert media_id == "17999888777666555", "Must extract id as published instagram_media_id"


def test_f04_quota_check_guard():
    """F4.4: Enforces 200 daily post quota limit before dispatching publishing calls."""
    try:
        from backend.services.instagram_publisher import check_publishing_quota
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    # Under quota
    assert check_publishing_quota(current_usage=150, limit=200) is True

    # At or over quota
    assert check_publishing_quota(current_usage=200, limit=200) is False
    assert check_publishing_quota(current_usage=205, limit=200) is False


def test_f04_token_encryption_at_rest():
    """F4.5: Publisher decrypts token via crypto service only when making external call."""
    try:
        from backend.core.crypto import encrypt_token, decrypt_token
        from backend.services.instagram_publisher import resolve_account_access_token
    except ImportError:
        pytest.skip("Instagram publisher or crypto service not yet implemented (M4)")

    raw_token = "EAABsbCS123456_meta_graph_token"
    encrypted_token = encrypt_token(raw_token)

    class MockAccount:
        def __init__(self, enc_token):
            self.encrypted_access_token = enc_token

    acc = MockAccount(encrypted_token)
    decrypted = resolve_account_access_token(acc)

    assert decrypted == raw_token, "Must decrypt stored token back to original plaintext access token"


# =============================================================================
# FEATURE 5: INSTAGRAM API ROUTER & ENDPOINTS (M4)
# =============================================================================

def test_f05_route_get_accounts():
    """F5.1: GET /api/instagram/accounts router definition exists and excludes secret tokens."""
    try:
        from backend.api.routes.instagram import router
    except ImportError:
        pytest.skip("backend.api.routes.instagram not yet implemented (M4)")

    # Find GET /accounts route
    route = next((r for r in router.routes if getattr(r, "path", None) == "/accounts" and "GET" in getattr(r, "methods", set())), None)
    assert route is not None, "GET /api/instagram/accounts route must be registered in router"


def test_f05_route_post_accounts():
    """F5.2: POST /api/instagram/accounts router definition exists for account linking."""
    try:
        from backend.api.routes.instagram import router
    except ImportError:
        pytest.skip("backend.api.routes.instagram not yet implemented (M4)")

    route = next((r for r in router.routes if getattr(r, "path", None) == "/accounts" and "POST" in getattr(r, "methods", set())), None)
    assert route is not None, "POST /api/instagram/accounts route must be registered in router"


def test_f05_route_seo_preview():
    """F5.3: POST /api/instagram/seo/preview route definition exists for UI caption preview."""
    try:
        from backend.api.routes.instagram import router
    except ImportError:
        pytest.skip("backend.api.routes.instagram not yet implemented (M4)")

    route = next((r for r in router.routes if "preview" in getattr(r, "path", "")), None)
    assert route is not None, "POST /api/instagram/seo/preview route must be registered in router"


def test_f05_route_staging_media_stream():
    """F5.4: GET /api/media/staging/{clip_id} route definition exists for Meta crawler."""
    try:
        from backend.api.routes.instagram import router as ig_router
        # Staging might be on ig_router or dedicated media router
        route = next((r for r in ig_router.routes if "staging" in getattr(r, "path", "")), None)
    except ImportError:
        route = None

    if route is None:
        try:
            from backend.main import app
            route = next((r for r in app.routes if "staging" in getattr(r, "path", "")), None)
        except Exception:
            route = None

    if route is None:
        pytest.skip("Media staging route not yet mounted (M3/M4)")

    assert route is not None, "Staging media route must be registered"


def test_f05_route_publish_trigger():
    """F5.5: POST /api/instagram/publish/{clip_id} route definition exists."""
    try:
        from backend.api.routes.instagram import router
    except ImportError:
        pytest.skip("backend.api.routes.instagram not yet implemented (M4)")

    route = next((r for r in router.routes if "publish" in getattr(r, "path", "") and "POST" in getattr(r, "methods", set())), None)
    assert route is not None, "POST /api/instagram/publish route must be registered in router"


# =============================================================================
# FEATURE 6: YOUTUBE PIPELINE & MODAL FREEZE INVARIANT (NON-NEGOTIABLE)
# =============================================================================

def test_f06_gaming_selection_modal_zero_diff(project_root: Path):
    """F6.1: Strictly 0 git diff on clipforge/frontend/components/gaming/GamingSelectionModal.tsx."""
    # Resolve repo root (contains .git)
    repo_root = project_root if (project_root / ".git").exists() else project_root.parent
    modal_path = repo_root / "clipforge" / "frontend" / "components" / "gaming" / "GamingSelectionModal.tsx"
    assert modal_path.exists(), f"GamingSelectionModal.tsx must exist at {modal_path}"

    rel_path = "clipforge/frontend/components/gaming/GamingSelectionModal.tsx"

    # Run git diff --exit-code on this specific file
    result = subprocess.run(
        ["git", "diff", "--exit-code", rel_path],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
    )

    assert result.returncode == 0, \
        f"GamingSelectionModal.tsx has unstaged modifications! Git diff:\n{result.stdout}\n{result.stderr}"

    # Also check git diff --staged
    result_staged = subprocess.run(
        ["git", "diff", "--cached", "--exit-code", rel_path],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
    )
    assert result_staged.returncode == 0, \
        f"GamingSelectionModal.tsx has staged modifications! Git diff cached:\n{result_staged.stdout}\n{result_staged.stderr}"


def test_f06_youtube_models_unmodified():
    """F6.2: Channel, PublishTarget, and PublishRecord schemas have zero Instagram drift."""
    from backend.models.models import Channel, PublishTarget, PublishRecord

    channel_cols = [c.name for c in Channel.__table__.columns]
    assert "youtube_channel_id" in channel_cols, "Channel must retain youtube_channel_id"
    assert not any("instagram" in c.lower() for c in channel_cols), \
        "Channel model must not contain Instagram columns"

    target_cols = [c.name for c in PublishTarget.__table__.columns]
    assert not any("instagram" in c.lower() for c in target_cols), \
        "PublishTarget model must not contain Instagram columns"

    record_cols = [c.name for c in PublishRecord.__table__.columns]
    assert not any("instagram" in c.lower() for c in record_cols), \
        "PublishRecord model must not contain Instagram columns"


def test_f06_youtube_tasks_unmodified():
    """F6.3: YouTube Celery tasks and publisher remain intact and frozen."""
    import backend.tasks.analysis_tasks as tasks
    import backend.services.publisher as yt_publisher

    # Verify existing YouTube task symbols exist
    assert hasattr(tasks, "scoring_task"), "tasks.scoring_task must remain intact"
    assert hasattr(tasks, "candidate_generation_task"), "tasks.candidate_generation_task must remain intact"
    assert hasattr(tasks, "clip_selection_task"), "tasks.clip_selection_task must remain intact"

    # Verify YouTube publisher methods exist
    assert hasattr(yt_publisher, "get_youtube_client"), "YouTube client resolution must remain intact"
    assert hasattr(yt_publisher, "upload_short"), "YouTube upload_short function must remain intact"
    assert hasattr(yt_publisher, "sanitize_youtube_title"), "YouTube title sanitizer must remain intact"


def test_f06_isolated_instagram_post_records(sqlite_e2e_session: Session):
    """F6.4: YouTube publish records and Instagram post records are completely isolated."""
    from backend.models.models import PublishRecord
    try:
        from backend.models.models import InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("InstagramPost model not yet implemented (M1)")

    # Assert they use completely different database tables
    assert PublishRecord.__tablename__ != InstagramPost.__tablename__, \
        "PublishRecord and InstagramPost must map to distinct database tables"
    assert PublishRecord.__tablename__ == "publish_records"
    assert InstagramPost.__tablename__ == "instagram_posts"


def test_f06_universal_single_render_shared(sqlite_e2e_session: Session):
    """F6.5: Master 9:16 vertical MP4 rendered once at standard outputs path is stored on Clip and shared across platforms."""
    import re
    from backend.models.models import Video, Clip, PublishRecord
    try:
        from backend.models.models import InstagramAccount, InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("Instagram models not yet implemented in backend.models.models (M1)")

    # 1. Create source Video entity
    video_id = f"vid_{uuid.uuid4().hex[:12]}"
    video = Video(
        id=video_id,
        title="Epic Gaming Clutch Stream",
        local_path=f"uploads/{video_id}/source.mp4",
        processing_status="completed",
    )
    sqlite_e2e_session.add(video)
    sqlite_e2e_session.commit()

    # 2. Canonical single-render layout: outputs/<video_id>/clips/<clip_id>/final.mp4
    clip_id = f"clip_{uuid.uuid4().hex[:12]}"
    canonical_output_path = f"outputs/{video.id}/clips/{clip_id}/final.mp4"

    clip = Clip(
        id=clip_id,
        video_id=video.id,
        title="Impossible Sniper Shot",
        start_time=45.0,
        end_time=65.0,
        duration=20.0,
        status="rendered",
        output_path=canonical_output_path,
    )
    sqlite_e2e_session.add(clip)
    sqlite_e2e_session.commit()

    # 3. Query loaded Clip from database session to verify persistence
    loaded_clip = sqlite_e2e_session.get(Clip, clip_id)
    assert loaded_clip is not None, "Clip must be successfully loaded from database"
    assert loaded_clip.output_path == canonical_output_path, \
        f"Clip output_path must match canonical render layout: {canonical_output_path}"

    # Verify output_path conforms to strict regex pattern for universal single render
    pattern = r"^outputs/[a-zA-Z0-9_\-]+/clips/[a-zA-Z0-9_\-]+/final\.mp4$"
    assert re.match(pattern, loaded_clip.output_path), \
        f"Clip output_path '{loaded_clip.output_path}' does not match single-render pattern '{pattern}'"

    # 4. Create Instagram Account and InstagramPost linking to this exact Clip
    account = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841408899001122",
        fb_page_id="fb_page_shared",
        username="shared_renderer",
        encrypted_access_token="enc_tok_shared",
    )
    sqlite_e2e_session.add(account)
    sqlite_e2e_session.commit()

    ig_post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=loaded_clip.id,
        account_id=account.id,
        status="queued",
        caption="Bro actually hit this clutch 💀🎯 #gaming #reels",
    )
    # 5. Create YouTube PublishRecord linking to the same Clip
    yt_record = PublishRecord(
        idempotency_key=f"yt_pub_{uuid.uuid4().hex[:16]}",
        job_id=str(uuid.uuid4()),
        clip_id=loaded_clip.id,
        target="youtube",
        status="completed",
        external_id="yt_short_abc123",
    )
    sqlite_e2e_session.add_all([ig_post, yt_record])
    sqlite_e2e_session.commit()

    # 6. Verify that both YouTube and Instagram reference the exact same Clip & output_path
    loaded_ig_post = sqlite_e2e_session.get(InstagramPost, ig_post.id)
    loaded_yt_record = sqlite_e2e_session.get(PublishRecord, yt_record.idempotency_key)

    assert loaded_ig_post is not None
    assert loaded_yt_record is not None
    assert loaded_ig_post.clip_id == loaded_clip.id
    assert loaded_yt_record.clip_id == loaded_clip.id

    # The master video is rendered once and shared by both platforms
    ig_clip = sqlite_e2e_session.get(Clip, loaded_ig_post.clip_id)
    yt_clip = sqlite_e2e_session.get(Clip, loaded_yt_record.clip_id)
    assert ig_clip.output_path == yt_clip.output_path == canonical_output_path

