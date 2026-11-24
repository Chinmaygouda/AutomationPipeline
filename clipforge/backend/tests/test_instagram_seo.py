"""
Unit and integration test suite for Visual Frame-Aware Instagram SEO Engine.
Verifies mobile caption truncation (<125 chars), 3-tier hashtag taxonomy (3-5 cap, max 7),
micro-CTA presence, 6-mood deterministic heuristic matrix, multimodal AI mock parsing,
and strict isolation from YouTube artifacts.
"""

import json
import re
import json
import tempfile
from pathlib import Path
from typing import Dict
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from PIL import Image

from backend.core.config import settings
from backend.services.instagram_seo import (
    FALLBACK_MOOD_MATRIX,
    BANNED_HASHTAGS,
    assemble_tiered_hashtags,
    assemble_instagram_caption,
    generate_instagram_fallback_seo,
    generate_instagram_seo,
    generate_instagram_seo_sync,
)


@pytest.fixture(autouse=True)
def disable_external_api_keys(monkeypatch):
    """Ensure unit tests run deterministically without slow external network calls unless explicitly testing AI mock."""
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", "")


@pytest.fixture
def synthetic_mood_frames():
    """Generates synthetic RGB frames matching all 6 CV mood profiles."""
    temp_dir = Path(tempfile.gettempdir()) / "test_ig_vision_frames"
    temp_dir.mkdir(parents=True, exist_ok=True)

    frames: Dict[str, Path] = {
        "fire_explosion": temp_dir / "frame_fire.jpg",
        "neon_cyber": temp_dir / "frame_neon.jpg",
        "night_stealth": temp_dir / "frame_stealth.jpg",
        "nature_green": temp_dir / "frame_nature.jpg",
        "intense_bright": temp_dir / "frame_bright.jpg",
        "action_balanced": temp_dir / "frame_balanced.jpg",
    }

    # 1. Fire / Explosion (Red dominant)
    Image.new("RGB", (320, 240), color=(240, 50, 20)).save(str(frames["fire_explosion"]))
    # 2. Neon / Cyber (Blue dominant)
    Image.new("RGB", (320, 240), color=(20, 80, 240)).save(str(frames["neon_cyber"]))
    # 3. Night / Stealth (Dark <65)
    Image.new("RGB", (320, 240), color=(25, 25, 35)).save(str(frames["night_stealth"]))
    # 4. Nature / Green (Green dominant)
    Image.new("RGB", (320, 240), color=(30, 220, 40)).save(str(frames["nature_green"]))
    # 5. Intense / Bright (Brightness >185)
    Image.new("RGB", (320, 240), color=(235, 235, 235)).save(str(frames["intense_bright"]))
    # 6. Action / Balanced (Uniform)
    Image.new("RGB", (320, 240), color=(128, 128, 128)).save(str(frames["action_balanced"]))

    yield frames

    for p in frames.values():
        if p.exists():
            try:
                p.unlink()
            except Exception:
                pass


@pytest.mark.asyncio
async def test_caption_hook_length_strictly_under_125_chars(synthetic_mood_frames):
    """Verifies that generated caption hooks are strictly under 125 characters across all moods and clips."""
    # 1. Check all predefined hooks in fallback matrix
    for mood, entry in FALLBACK_MOOD_MATRIX.items():
        for hook in entry["hooks"]:
            assert len(hook) < 125, f"Hook '{hook}' in mood '{mood}' exceeds 124 characters!"

    # 2. Check generated output via generate_instagram_seo across multiple clip indices
    for mood, frame_path in synthetic_mood_frames.items():
        for clip_idx in range(1, 8):
            res = await generate_instagram_seo(
                video_path="",
                thumbnail_path=str(frame_path),
                game_name="Grand Theft Auto VI",
                clip_index=clip_idx,
            )
            hook = res["caption_hook"]
            assert len(hook) < 125, f"Generated hook '{hook}' has length {len(hook)} >= 125!"
            assert len(hook) > 5, "Hook is too short"


def test_assemble_instagram_caption_truncation():
    """Verifies that assemble_instagram_caption actively truncates excessively long hooks to <125 characters."""
    long_hook = "This is an outrageously long hook headline designed to exceed the mobile truncation boundary for Instagram Reels captions and push the fold"
    assert len(long_hook) > 125

    assembled = assemble_instagram_caption(
        hook=long_hook,
        context="Action context",
        micro_cta="Send this to someone 💀",
        hashtags=["#gaming", "#reels"],
    )

    first_line = assembled.split("\n\n")[0]
    assert len(first_line) < 125
    assert first_line.endswith("...")


def test_3_tier_hashtag_structure_and_cap():
    """
    Verifies 3-tier hashtag structure (Tier 1: category, Tier 2: niche, Tier 3: action)
    and strictly 3-5 tags (max 7 with custom tags).
    """
    tags = assemble_tiered_hashtags(
        tier1=["#gaming", "#reels"],
        game_name="GTA 6",
        tier3=["#carphysicsfail", "#explosivemoment"],
        min_tags=3,
        max_tags=5,
        hard_limit=7,
    )

    # Count assertion: between 3 and 5
    assert 3 <= len(tags) <= 5, f"Expected 3-5 tags, got {len(tags)}: {tags}"

    # Tier 1 verification
    assert "#gaming" in tags or "#reels" in tags

    # Tier 2 verification
    assert "#gta6" in tags

    # Tier 3 verification
    assert "#carphysicsfail" in tags or "#explosivemoment" in tags

    # Strict ban assertion
    for tag in tags:
        assert tag.lower() not in BANNED_HASHTAGS, f"Banned tag {tag} found in {tags}"


def test_banned_hashtags_filtered():
    """Verifies that banned tags (#shorts, #fyp, #viral, #explore, etc.) are strictly excluded."""
    dirty_custom = "#fyp, #shorts, #viral, #trending, #explorepage, #LEGIT, #foryou"
    tags = assemble_tiered_hashtags(
        tier1=["#gaming", "#reels"],
        game_name="Valorant",
        tier3=["#clutchsniper"],
        custom_hashtags=dirty_custom,
    )

    for banned in BANNED_HASHTAGS:
        assert banned not in tags, f"Banned tag '{banned}' was not filtered!"

    assert "#legit" in tags
    assert len(tags) <= 7


@pytest.mark.asyncio
async def test_micro_cta_presence(synthetic_mood_frames):
    """Verifies micro-CTA prompting shares/comments is present in caption_body and full_caption."""
    cta_regex = re.compile(r"(?i)(send this|tag a friend|drop a comment|needs driving lessons|jump-scared|dedicated sniper)")

    for mood, frame_path in synthetic_mood_frames.items():
        res = await generate_instagram_seo(
            video_path="",
            thumbnail_path=str(frame_path),
            game_name="Elden Ring",
            clip_index=1,
        )

        body = res["caption_body"]
        full = res["full_caption"]

        assert cta_regex.search(body), f"Micro-CTA not found in caption_body for mood {mood}: {body}"
        assert cta_regex.search(full), f"Micro-CTA not found in full_caption for mood {mood}: {full}"


@pytest.mark.asyncio
async def test_fallback_matrix_all_six_moods(synthetic_mood_frames):
    """Verifies deterministic heuristic fallback coverage across all 6 visual moods."""
    expected_actions = {
        "fire_explosion": "explosive impact",
        "neon_cyber": "high-speed drift",
        "night_stealth": "stealth infiltration",
        "nature_green": "mountain escape",
        "intense_bright": "sniper clutch",
        "action_balanced": "unscripted play",
    }

    for mood, frame_path in synthetic_mood_frames.items():
        res = await generate_instagram_seo(
            video_path="",
            thumbnail_path=str(frame_path),
            game_name="Apex Legends",
            clip_index=1,
        )

        assert res["visual_mood"] == mood, f"Expected mood {mood}, got {res['visual_mood']}"
        assert res["dominant_action"] == expected_actions[mood]
        assert len(res["hashtags"]) >= 3
        assert len(res["caption_hook"]) < 125
        assert "caption_body" in res
        assert "full_caption" in res


@pytest.mark.asyncio
async def test_ai_vision_mock_parsing_and_structuring(synthetic_mood_frames):
    """Verifies that multimodal AI vision responses from Groq / OpenRouter are parsed and structured correctly."""
    mock_ai_json = {
        "caption_hook": "He literally jumped over the rocket 😱🚀",
        "visual_action": "Player executes frame-perfect jump evading direct RPG rocket strike.",
        "micro_cta": "Send this to someone who needs to see this dodge 💀",
        "dominant_action": "rocket dodge",
        "tier1_hashtags": ["#gaming", "#reels"],
        "tier2_hashtags": ["#fortnite"],
        "tier3_hashtags": ["#rocketdodge", "#clutchmoment"],
    }

    frame_path = synthetic_mood_frames["action_balanced"]

    with patch("backend.services.instagram_seo.settings") as mock_settings:
        mock_settings.GROQ_API_KEY = "mock_groq_key"
        mock_settings.OPENROUTER_API_KEY = ""

        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(mock_ai_json),
                    }
                }
            ]
        }

        with patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post:
            mock_post.return_value = mock_resp

            res = await generate_instagram_seo(
                video_path="",
                thumbnail_path=str(frame_path),
                game_name="Fortnite",
                clip_index=1,
            )

            assert res["caption_hook"] == "He literally jumped over the rocket 😱🚀"
            assert len(res["caption_hook"]) < 125
            assert "rocket dodge" in res["dominant_action"]
            assert "#fortnite" in res["hashtags"]
            assert "#rocketdodge" in res["hashtags"]
            assert "#reels" in res["hashtags"]
            assert "Send this to someone" in res["caption_body"]
            assert "Send this to someone" in res["full_caption"]
            assert mock_post.called


@pytest.mark.asyncio
async def test_strict_separation_from_youtube_no_shorts_artifacts(synthetic_mood_frames):
    """Verifies complete absence of YouTube artifacts (#Shorts, 15 search tags array)."""
    for mood, frame_path in synthetic_mood_frames.items():
        res = await generate_instagram_seo(
            video_path="",
            thumbnail_path=str(frame_path),
            game_name="Cyberpunk",
            clip_index=1,
        )

        # 1. No #shorts in hook
        assert "#shorts" not in res["caption_hook"].lower()

        # 2. No #shorts in hashtags
        assert "#shorts" not in [h.lower() for h in res["hashtags"]]

        # 3. No #shorts in full caption
        assert "#shorts" not in res["full_caption"].lower()

        # 4. No YouTube "tags" array (15 search tags)
        assert "tags" not in res, "YouTube search 'tags' field must NOT be present in Instagram SEO schema"


@pytest.mark.asyncio
async def test_empty_transcript_and_foreign_characters(synthetic_mood_frames):
    """Verifies stability with empty transcripts and foreign / special characters in game names and transcripts."""
    frame_path = synthetic_mood_frames["nature_green"]

    res = await generate_instagram_seo(
        video_path="",
        transcript="",
        game_name="Şampiyon GTA 6: Özel Bölüm!",
        thumbnail_path=str(frame_path),
        clip_index=2,
    )

    assert res["caption_hook"]
    assert len(res["caption_hook"]) < 125
    assert len(res["hashtags"]) >= 3
    # Check that hashtags are cleaned and valid alphanumeric
    for tag in res["hashtags"]:
        assert re.match(r"^#[a-z0-9_]+$", tag), f"Invalid hashtag format: {tag}"


def test_sync_wrapper_parity(synthetic_mood_frames):
    """Verifies generate_instagram_seo_sync produces matching dictionary schema without event loop conflicts."""
    frame_path = synthetic_mood_frames["neon_cyber"]

    sync_res = generate_instagram_seo_sync(
        video_path="",
        transcript="Outran the cops with zero health remaining",
        game_name="Need For Speed",
        thumbnail_path=str(frame_path),
        clip_index=1,
    )

    required_keys = {"caption_hook", "caption_body", "hashtags", "full_caption", "visual_mood", "dominant_action"}
    assert set(sync_res.keys()) == required_keys

    assert len(sync_res["caption_hook"]) < 125
    assert 3 <= len(sync_res["hashtags"]) <= 5
    assert sync_res["visual_mood"] == "neon_cyber"
    assert sync_res["dominant_action"] == "high-speed drift"
    assert "#needforspeed" in sync_res["hashtags"]


@pytest.mark.asyncio
async def test_missing_video_and_thumbnail_graceful_handling():
    """Verifies that missing or non-existent files do not crash the engine and return valid fallback SEO."""
    res = await generate_instagram_seo(
        video_path="/non/existent/path/to/video.mp4",
        thumbnail_path="/non/existent/path/to/thumb.jpg",
        game_name="Minecraft",
        clip_index=1,
    )

    required_keys = {"caption_hook", "caption_body", "hashtags", "full_caption", "visual_mood", "dominant_action"}
    assert set(res.keys()) == required_keys
    assert res["visual_mood"] == "action_balanced"
    assert len(res["caption_hook"]) < 125
    assert len(res["hashtags"]) >= 3
