"""
test_e2e_instagram_tier2_boundaries.py
======================================
Tier 2: Boundary Value Analysis (BVA) & Corner Cases for Instagram Reels Pipeline.
Covers 4 Boundary Categories (8 tests per category, 32 total tests):
- Category 1: SEO Engine Boundaries (Empty transcripts, dark frames, extreme duration, emojis, rate limits)
- Category 2: Media Bridge Boundaries (Expiry boundary, path traversal, out-of-bounds ranges, malformed ranges)
- Category 3: Reels Publisher Boundaries (Container ERROR/EXPIRED, transient 500 retry, caption >2200, daily quota)
- Category 4: Database & Schema Boundaries (IntegrityError, cascades, 404 lookups, inactive accounts, mock mode)
"""

import os
import sys
import json
import uuid
import time
from pathlib import Path
from typing import Dict, Any, List
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError


# =============================================================================
# CATEGORY 1: SEO ENGINE BOUNDARIES
# =============================================================================

def test_t2_seo_empty_transcript_visual_fallback():
    """T2.1: Handles empty or None transcript by relying strictly on visual frames."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    seo_empty = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "fire_explosion", "dominant_action": "helicopter crash"},
        game_name="GTA 6",
        transcript="",
    )
    seo_none = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "fire_explosion", "dominant_action": "helicopter crash"},
        game_name="GTA 6",
        transcript=None,
    )

    assert seo_empty["caption_hook"], "Empty transcript must still generate a curiosity hook"
    assert seo_none["caption_hook"], "None transcript must still generate a curiosity hook"
    assert len(seo_empty["hashtags"]) >= 3, "Empty transcript must still generate tiered hashtags"


def test_t2_seo_monochromatic_or_dark_frames(tmp_path: Path):
    """T2.2: Purely black or dark frames gracefully classify into a safe fallback mood."""
    try:
        from backend.services.instagram_seo import analyze_frame_cv_features
    except ImportError:
        pytest.skip("analyze_frame_cv_features not yet implemented (M2)")

    from PIL import Image

    # Create solid pitch black image
    black_img = Image.new("RGB", (64, 64), color=(0, 0, 0))
    black_path = tmp_path / "black_frame.jpg"
    black_img.save(black_path)

    features = analyze_frame_cv_features(black_path)
    assert isinstance(features, dict), "CV features must be a dict"
    mood = features.get("visual_mood") or features.get("mood")
    assert mood in ["night_stealth", "action_balanced", "intense_bright", "neon_cyber"], \
        f"Dark frames must classify into safe fallback mood, got '{mood}'"


def test_t2_seo_extreme_video_duration_short(tmp_path: Path):
    """T2.3: Extremely short video duration (e.g. 1.5 seconds) samples keyframes safely."""
    try:
        from backend.services.instagram_seo import extract_clip_keyframes
    except ImportError:
        pytest.skip("extract_clip_keyframes not yet implemented (M2)")

    # Provide a thumbnail fallback to verify short duration handling
    thumb = tmp_path / "short_thumb.jpg"
    from PIL import Image
    Image.new("RGB", (32, 32), color=(255, 0, 0)).save(thumb)

    keyframes = extract_clip_keyframes("non_existent_short.mp4", count=3, existing_thumb=str(thumb))
    assert len(keyframes) >= 1, "Must return at least existing thumbnail on missing/short video"


def test_t2_seo_extreme_video_duration_long(tmp_path: Path):
    """T2.4: Extremely long video duration (2 hours) calculates intervals and generates SEO without overflow."""
    try:
        from backend.services.instagram_seo import (
            extract_clip_keyframes,
            analyze_frame_cv_features,
            generate_instagram_fallback_seo,
        )
    except ImportError:
        pytest.skip("Instagram SEO engine or keyframe extraction not yet implemented (M2)")

    import subprocess
    from unittest.mock import patch
    from PIL import Image

    # 1. Create dummy video file to simulate a 2-hour stream highlight
    long_video = tmp_path / f"stream_2hours_{uuid.uuid4().hex[:8]}.mp4"
    long_video.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 1024)

    sampled_timestamps: List[float] = []

    def mock_sub_run(cmd, *args, **kwargs):
        # When ffprobe queries duration, return 7200.0s (2 hours)
        if "ffprobe" in cmd[0]:
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="7200.0\n", stderr="")
        # When ffmpeg extracts frame at timestamp, record the timestamp and generate image
        elif "ffmpeg" in cmd[0]:
            if "-ss" in cmd:
                ss_idx = cmd.index("-ss")
                sampled_timestamps.append(float(cmd[ss_idx + 1]))
            out_file = Path(cmd[-1])
            Image.new("RGB", (64, 64), color=(180, 50, 50)).save(out_file)
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="", stderr="")
        return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="", stderr="")

    # 2. Execute keyframe extraction with patched probe returning duration=7200.0
    with patch("backend.services.vision_analyzer.subprocess.run", side_effect=mock_sub_run):
        keyframes = extract_clip_keyframes(str(long_video), count=3)

    # 3. Assert intervals calculated by vision_analyzer match 25%, 50%, 75% of 7200s
    assert len(keyframes) == 3, "Must extract 3 keyframes for 2-hour video"
    assert sampled_timestamps == [1800.0, 3600.0, 5400.0], \
        f"Keyframe extractor must sample at 1800s, 3600s, 5400s; got {sampled_timestamps}"
    assert all(kf.exists() and kf.stat().st_size > 0 for kf in keyframes), \
        "All extracted keyframe image files must exist on disk"

    # 4. Feed the extracted frame into CV feature analyzer and Instagram SEO engine
    primary_frame = keyframes[1]  # Middle frame at 50% (3600s)
    cv_features = analyze_frame_cv_features(primary_frame)
    assert isinstance(cv_features, dict)
    assert "visual_mood" in cv_features or "mood" in cv_features

    # 5. Verify the SEO engine generates Instagram-native metadata from the 2-hour clip
    seo_result = generate_instagram_fallback_seo(
        cv_features=cv_features,
        game_name="GTA 6",
        clip_index=1,
    )
    assert seo_result["caption_hook"], "SEO engine must generate hook for long-duration clip"
    assert len(seo_result["caption_hook"]) <= 125, "Hook must satisfy <125 char mobile feed limit"
    assert len(seo_result["hashtags"]) >= 3, "Must generate tiered hashtags"
    assert "#Shorts" not in seo_result["full_caption"], "Instagram caption must not contain #Shorts"


def test_t2_seo_non_english_and_multibyte_emojis():
    """T2.5: Preserves non-English characters, kanji, and complex emojis without encoding corruption."""
    try:
        from backend.services.instagram_seo import generate_instagram_fallback_seo
    except ImportError:
        pytest.skip("backend.services.instagram_seo not yet implemented (M2)")

    multibyte_title = "ゼルダの伝説 ティアーズ オブ ザ キングダム 🎮⚔️🔥💀"
    seo = generate_instagram_fallback_seo(
        cv_features={"visual_mood": "fire_explosion", "dominant_action": "boss fight 伝説の戦い"},
        game_name=multibyte_title,
    )

    caption = seo.get("full_caption", "")
    assert isinstance(caption, str)
    # Ensure UTF-8 strings do not crash or produce mojibake
    encoded = caption.encode("utf-8")
    assert len(encoded) > len(caption), "Multibyte characters must encode properly as UTF-8 bytes"


def test_t2_seo_api_rate_limit_fallback(tmp_path: Path):
    """T2.6: When Vision API fails, sync wrapper activates fallback deterministic heuristic matrix."""
    try:
        from backend.services.instagram_seo import generate_instagram_seo_sync
    except ImportError:
        pytest.skip("generate_instagram_seo_sync not yet implemented (M2)")

    thumb = tmp_path / "fallback_thumb.jpg"
    from PIL import Image
    Image.new("RGB", (32, 32), color=(20, 20, 20)).save(thumb)

    result = generate_instagram_seo_sync(
        video_path="non_existent_path_triggering_fallback.mp4",
        thumbnail_path=str(thumb),
        game_name="GTA 6",
    )

    assert isinstance(result, dict)
    assert "caption_hook" in result, "Fallback must return valid caption_hook"
    assert len(result["caption_hook"]) > 0


def test_t2_seo_caption_hook_boundary_124_125_chars():
    """T2.7: Boundary check: Hook exceeding 124 chars is trimmed to <= 124 chars with ellipses."""
    try:
        from backend.services.instagram_seo import assemble_instagram_caption
    except ImportError:
        pytest.skip("assemble_instagram_caption not yet implemented (M2)")

    # Hook with 150 chars
    long_hook = "A" * 150
    caption = assemble_instagram_caption(hook=long_hook, context="context", micro_cta="cta", hashtags=["#tag"])

    # First line is the hook
    first_line = caption.split("\n\n")[0]
    assert len(first_line) <= 124, f"Hook must not exceed 124 chars before mobile truncation, got {len(first_line)}"
    assert first_line.endswith("..."), "Truncated hook must end with '...'"


def test_t2_seo_hashtag_count_min_max_bounds():
    """T2.8: Hashtags count respects strict bounds [3, 7] under all circumstances."""
    try:
        from backend.services.instagram_seo import assemble_tiered_hashtags
    except ImportError:
        pytest.skip("assemble_tiered_hashtags not yet implemented (M2)")

    # 1. Underflow case: empty candidate tags
    underflow_tags = assemble_tiered_hashtags(tier1=[], game_name=None, tier3=[])
    assert len(underflow_tags) >= 3, f"Must enforce min_tags=3 (got {len(underflow_tags)})"

    # 2. Overflow case: 20 candidate tags
    overflow_candidates = [f"#excessivetag{i}" for i in range(20)]
    overflow_tags = assemble_tiered_hashtags(tier1=overflow_candidates[:5], game_name="Grand Theft Auto", tier3=overflow_candidates[5:])
    assert len(overflow_tags) <= 7, f"Must enforce hard_limit=7 (got {len(overflow_tags)})"


# =============================================================================
# CATEGORY 2: MEDIA BRIDGE BOUNDARIES
# =============================================================================

def test_t2_bridge_exact_timestamp_expiration_403():
    """T2.9: Timestamp expired by exactly 1 second fails validation."""
    try:
        from backend.services.media_bridge import generate_staging_token, verify_staging_token
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    clip_id = "clip_boundary_expiry"
    now = int(time.time())

    # Expired 1 second ago
    expired_time = now - 1
    token = generate_staging_token(clip_id, expired_time)

    assert verify_staging_token(clip_id, token, expired_time) is False, \
        "Token expired by 1 second must fail verification"


def test_t2_bridge_path_traversal_prevention():
    """T2.10: Path traversal attacks in clip_id are strictly rejected."""
    try:
        from backend.services.media_bridge import validate_clip_id_safe
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    traversal_attacks = [
        "../../etc/passwd",
        "..\\..\\windows\\win.ini",
        "clip_123/../../../secret.env",
        "....//....//etc/shadow",
        "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "clip\x00_hidden",
    ]

    for attack in traversal_attacks:
        assert validate_clip_id_safe(attack) is False, \
            f"Path traversal payload '{attack}' must be rejected as unsafe"


def test_t2_bridge_out_of_bounds_byte_range_416(tmp_path: Path):
    """T2.11: Out-of-bounds byte range (start >= total_size) returns HTTP 416."""
    try:
        from backend.services.media_bridge import get_media_range_response
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    media_file = tmp_path / "video.mp4"
    total_size = 5000
    media_file.write_bytes(b"X" * total_size)

    # Request range starting way beyond file size
    response = get_media_range_response(media_file, "bytes=99999-100000")
    assert response.status_code == 416, "Out-of-bounds range must return HTTP 416 Range Not Satisfiable"
    assert response.headers.get("Content-Range") == f"bytes */{total_size}"


def test_t2_bridge_zero_byte_request_range(tmp_path: Path):
    """T2.12: Range bytes=0-0 returns exactly 1 byte with HTTP 206."""
    try:
        from backend.services.media_bridge import get_media_range_response
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    media_file = tmp_path / "video.mp4"
    total_size = 5000
    media_file.write_bytes(b"Z" * total_size)

    response = get_media_range_response(media_file, "bytes=0-0")
    assert response.status_code == 206
    assert response.headers.get("Content-Range") == f"bytes 0-0/{total_size}"
    assert response.headers.get("Content-Length") == "1"


def test_t2_bridge_malformed_range_header(tmp_path: Path):
    """T2.13: Malformed Range headers fall back gracefully without unhandled 500 error."""
    try:
        from backend.services.media_bridge import get_media_range_response
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    media_file = tmp_path / "video.mp4"
    media_file.write_bytes(b"Y" * 1000)

    malformed_headers = [
        "bytes=abc-xyz",
        "invalid_range_format",
        "bytes=",
        "bytes=-",
    ]

    for rh in malformed_headers:
        response = get_media_range_response(media_file, rh)
        # Should gracefully return HTTP 200 (full content) or HTTP 400 (Bad Request), NEVER 500
        assert response.status_code in [200, 400], \
            f"Malformed range '{rh}' returned unexpected status {response.status_code}"


def test_t2_bridge_inverted_range_header_416(tmp_path: Path):
    """T2.14: Inverted Range header (start > end, e.g. bytes=500-100) returns HTTP 416."""
    try:
        from backend.services.media_bridge import get_media_range_response
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    media_file = tmp_path / "video.mp4"
    media_file.write_bytes(b"W" * 1000)

    response = get_media_range_response(media_file, "bytes=500-100")
    assert response.status_code in [400, 416], \
        f"Inverted range header must return HTTP 416 or 400, got {response.status_code}"


def test_t2_bridge_suffix_range_handling(tmp_path: Path):
    """T2.15: Suffix range header (e.g. bytes=-200 for last 200 bytes) returns HTTP 206."""
    try:
        from backend.services.media_bridge import parse_byte_range
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    total_size = 1000
    start, end = parse_byte_range("bytes=-200", total_size)
    assert start == 800, f"Suffix range -200 should start at 800 (got {start})"
    assert end == 999, f"Suffix range -200 should end at 999 (got {end})"


def test_t2_bridge_empty_clip_id_or_missing_token_400_403():
    """T2.16: Missing token or empty clip_id returns invalid authorization."""
    try:
        from backend.services.media_bridge import verify_staging_token
    except ImportError:
        pytest.skip("backend.services.media_bridge not yet implemented (M3)")

    assert verify_staging_token("", "valid_looking_token", int(time.time()) + 1000) is False
    assert verify_staging_token("clip_123", "", int(time.time()) + 1000) is False
    assert verify_staging_token("clip_123", None, int(time.time()) + 1000) is False


# =============================================================================
# CATEGORY 3: REELS PUBLISHER BOUNDARIES
# =============================================================================

def test_t2_publisher_polling_error_status():
    """T2.17: Polling container returning status_code == 'ERROR' extracts error details."""
    try:
        from backend.services.instagram_publisher import parse_container_status
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    error_response = {
        "status_code": "ERROR",
        "status": "The video duration is outside the supported range.",
        "id": "17999111222333444",
    }

    status, err_msg = parse_container_status(error_response)
    assert status == "ERROR", "Status must be parsed as ERROR"
    assert "video duration" in err_msg.lower(), "Error message must be extracted from Meta response"


def test_t2_publisher_polling_expired_status():
    """T2.18: Polling container returning status_code == 'EXPIRED' marks container as expired."""
    try:
        from backend.services.instagram_publisher import parse_container_status
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    expired_response = {
        "status_code": "EXPIRED",
        "id": "17999111222333444",
    }

    status, err_msg = parse_container_status(expired_response)
    assert status == "EXPIRED"


def test_t2_publisher_transient_http_500_backoff_retry():
    """T2.19: Transient HTTP 500/503 from Meta Graph API triggers exponential retry."""
    try:
        from backend.services.instagram_publisher import should_retry_meta_error
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    # Transient 500, 503 should be retried
    assert should_retry_meta_error(http_status=500, attempt=1, max_attempts=3) is True
    assert should_retry_meta_error(http_status=503, attempt=2, max_attempts=3) is True

    # Client errors 400, 401 should NOT be retried
    assert should_retry_meta_error(http_status=400, attempt=1, max_attempts=3) is False
    assert should_retry_meta_error(http_status=401, attempt=1, max_attempts=3) is False


def test_t2_publisher_transient_http_500_exhaustion_failure():
    """T2.20: Exceeding max attempts on HTTP 500 stops retrying and halts."""
    try:
        from backend.services.instagram_publisher import should_retry_meta_error
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    # Attempt 3 of 3 -> do not retry further
    assert should_retry_meta_error(http_status=500, attempt=3, max_attempts=3) is False


def test_t2_publisher_caption_character_limit_rejection():
    """T2.21: Caption exceeding Meta Graph API 2,200 character limit is validated/truncated."""
    try:
        from backend.services.instagram_publisher import validate_or_truncate_caption
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    oversized_caption = "A" * 2500
    result = validate_or_truncate_caption(oversized_caption)

    assert len(result) <= 2200, f"Caption must not exceed 2200 chars (was {len(result)})"


def test_t2_publisher_daily_quota_exceeded():
    """T2.22: Reaching 200 daily posts raises QuotaExceededException or returns False."""
    try:
        from backend.services.instagram_publisher import check_publishing_quota
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    assert check_publishing_quota(current_usage=200, limit=200) is False
    assert check_publishing_quota(current_usage=201, limit=200) is False


def test_t2_publisher_invalid_video_url_format():
    """T2.23: Video URL with non-HTTPS scheme or invalid host is rejected."""
    try:
        from backend.services.instagram_publisher import validate_staging_video_url
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    # Non-HTTPS
    assert validate_staging_video_url("http://media.clipforge.app/video.mp4") is False
    # Local file
    assert validate_staging_video_url("file:///etc/passwd") is False
    # Valid HTTPS
    assert validate_staging_video_url("https://media.clipforge.app/api/media/staging/123") is True


def test_t2_publisher_meta_api_rate_limit_error_32():
    """T2.24: Handles Meta rate limit error code 32 (Page-level throttling) as retryable or rate-limited."""
    try:
        from backend.services.instagram_publisher import parse_meta_api_error
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    meta_err = {
        "error": {
            "message": "(#32) Page request limit reached",
            "type": "OAuthException",
            "code": 32,
            "fbtrace_id": "AxYz123456",
        }
    }

    parsed = parse_meta_api_error(meta_err)
    assert parsed.get("is_rate_limited") is True, "Meta error code 32 must be identified as rate limit"


# =============================================================================
# CATEGORY 4: DATABASE & SCHEMA BOUNDARIES
# =============================================================================

def test_t2_db_duplicate_ig_user_id_integrity_error(sqlite_e2e_session: Session):
    """T2.25: Attempting to insert duplicate ig_user_id raises IntegrityError."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented (M1)")

    duplicate_id = "17841400099998888"
    acc1 = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id=duplicate_id,
        fb_page_id="fb_page_1",
        username="user_one",
        encrypted_access_token="enc_tok_1",
    )
    sqlite_e2e_session.add(acc1)
    sqlite_e2e_session.commit()

    acc2 = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id=duplicate_id,
        fb_page_id="fb_page_2",
        username="user_two",
        encrypted_access_token="enc_tok_2",
    )
    sqlite_e2e_session.add(acc2)

    with pytest.raises(IntegrityError):
        sqlite_e2e_session.commit()
    sqlite_e2e_session.rollback()


def test_t2_db_cascade_deletion_of_child_posts(sqlite_e2e_session: Session):
    """T2.26: Deleting InstagramAccount cascades to delete all associated InstagramPost records."""
    try:
        from backend.models.models import Video, Clip, InstagramAccount, InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("Instagram models not yet implemented (M1)")

    # Setup Video and Clip
    video = Video(id=str(uuid.uuid4()), title="Vid", local_path="v.mp4")
    sqlite_e2e_session.add(video)
    sqlite_e2e_session.commit()

    clip = Clip(id=str(uuid.uuid4()), video_id=video.id, title="Clp", start_time=0.0, end_time=10.0, duration=10.0)
    sqlite_e2e_session.add(clip)
    sqlite_e2e_session.commit()

    # Setup Account
    account = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841401122334455",
        fb_page_id="fb_page_3",
        username="cascade_user",
        encrypted_access_token="enc_tok_casc",
    )
    sqlite_e2e_session.add(account)
    sqlite_e2e_session.commit()

    # Setup 2 Posts
    post1 = InstagramPost(id=str(uuid.uuid4()), clip_id=clip.id, account_id=account.id, status="queued", caption="P1")
    post2 = InstagramPost(id=str(uuid.uuid4()), clip_id=clip.id, account_id=account.id, status="published", caption="P2")
    sqlite_e2e_session.add_all([post1, post2])
    sqlite_e2e_session.commit()

    p1_id, p2_id = post1.id, post2.id

    # Delete Account
    sqlite_e2e_session.delete(account)
    sqlite_e2e_session.commit()

    # Assert posts are gone
    assert sqlite_e2e_session.get(InstagramPost, p1_id) is None
    assert sqlite_e2e_session.get(InstagramPost, p2_id) is None


def test_t2_db_cascade_deletion_on_clip_delete(sqlite_e2e_session: Session):
    """T2.27: Deleting Clip cascades to delete associated InstagramPost records."""
    try:
        from backend.models.models import Video, Clip, InstagramAccount, InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("Instagram models not yet implemented (M1)")

    video = Video(id=str(uuid.uuid4()), title="Vid2", local_path="v2.mp4")
    sqlite_e2e_session.add(video)
    sqlite_e2e_session.commit()

    clip = Clip(id=str(uuid.uuid4()), video_id=video.id, title="Clp2", start_time=0.0, end_time=10.0, duration=10.0)
    sqlite_e2e_session.add(clip)
    sqlite_e2e_session.commit()

    account = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841409988776655",
        fb_page_id="fb_page_4",
        username="cascade_clip_user",
        encrypted_access_token="enc_tok_clip",
    )
    sqlite_e2e_session.add(account)
    sqlite_e2e_session.commit()

    post = InstagramPost(id=str(uuid.uuid4()), clip_id=clip.id, account_id=account.id, status="queued", caption="P3")
    sqlite_e2e_session.add(post)
    sqlite_e2e_session.commit()

    post_id = post.id
    sqlite_e2e_session.delete(clip)
    sqlite_e2e_session.commit()

    assert sqlite_e2e_session.get(InstagramPost, post_id) is None, \
        "InstagramPost must be deleted via cascade when parent Clip is deleted"


def test_t2_db_missing_account_or_post_returns_none_or_404(sqlite_e2e_session: Session):
    """T2.28: Querying non-existent account or post returns None without session corruption."""
    try:
        from backend.models.models import InstagramAccount, InstagramPost
    except (ImportError, AttributeError):
        pytest.skip("Instagram models not yet implemented (M1)")

    non_existent_id = str(uuid.uuid4())
    account = sqlite_e2e_session.get(InstagramAccount, non_existent_id)
    post = sqlite_e2e_session.get(InstagramPost, non_existent_id)

    assert account is None, "Non-existent account must return None"
    assert post is None, "Non-existent post must return None"


def test_t2_db_inactive_account_rejection():
    """T2.29: Publishing operation on is_active=False account raises inactive account error."""
    try:
        from backend.services.instagram_publisher import validate_account_active
    except ImportError:
        pytest.skip("validate_account_active not yet implemented (M4)")

    class MockAccount:
        is_active = False
        username = "inactive_user"

    assert validate_account_active(MockAccount()) is False, \
        "Inactive account must be rejected for publishing"


def test_t2_db_test_account_mock_enforcement():
    """T2.30: Publishing with is_test=True account enforces mock mode without external network calls."""
    try:
        from backend.services.instagram_publisher import is_mock_publishing_required
    except ImportError:
        pytest.skip("backend.services.instagram_publisher not yet implemented (M4)")

    class MockTestAccount:
        is_test = True

    class MockLiveAccount:
        is_test = False

    assert is_mock_publishing_required(MockTestAccount()) is True, \
        "is_test=True must enforce mock mode"
    assert is_mock_publishing_required(MockLiveAccount()) is False, \
        "is_test=False must use live mode"


def test_t2_db_string_length_limits():
    """T2.31: Inspects model column string lengths for ig_user_id (64) and username (255)."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented (M1)")

    ig_user_id_col = InstagramAccount.__table__.columns.get("ig_user_id")
    username_col = InstagramAccount.__table__.columns.get("username")

    assert ig_user_id_col is not None, "ig_user_id column must exist"
    assert getattr(ig_user_id_col.type, "length", None) == 64, \
        f"ig_user_id column length should be 64, got {getattr(ig_user_id_col.type, 'length', None)}"

    assert username_col is not None, "username column must exist"
    assert getattr(username_col.type, "length", None) == 255, \
        f"username column length should be 255, got {getattr(username_col.type, 'length', None)}"


def test_t2_db_timestamp_timezone_awareness(sqlite_e2e_session: Session):
    """T2.32: InstagramAccount and InstagramPost have timezone-aware created_at columns."""
    try:
        from backend.models.models import InstagramAccount
    except (ImportError, AttributeError):
        pytest.skip("InstagramAccount model not yet implemented (M1)")

    created_at_col = InstagramAccount.__table__.columns.get("created_at")
    assert created_at_col is not None, "created_at column must exist on InstagramAccount"
    assert getattr(created_at_col.type, "timezone", False) is True, \
        "created_at column must be timezone-aware (DateTime(timezone=True))"
