"""
test_vision_analyzer.py
=======================
Integration and unit tests for the Vision Frame Analysis AI Agent.
Verifies:
1. Keyframe extraction and Computer Vision feature extraction (mood, brightness, complexity).
2. Unique curiosity-gap title generation for live stream clips.
3. Guarantee that clips NEVER clone the parent livestream broadcast title.
4. Minimum 5 viral hashtags in descriptions and 10-15 ranked search tags.
5. On-screen persistent hook headlines with expressive emojis.
6. Foreign language / non-English (e.g. Turkish) streams with empty transcripts.
"""

import os
import json
import tempfile
from pathlib import Path
import pytest
from PIL import Image

from backend.services.vision_analyzer import (
    extract_clip_keyframes,
    analyze_frame_cv_features,
    generate_visual_heuristic_seo,
    analyze_clip_vision,
    analyze_clip_vision_sync,
)
from backend.services.seo_engine import generate_shorts_seo, generate_shorts_seo_sync


@pytest.fixture
def sample_test_frames():
    """Generates temporary synthetic frames with distinct color moods."""
    temp_dir = Path(tempfile.gettempdir()) / "test_vision_fixtures"
    temp_dir.mkdir(parents=True, exist_ok=True)

    # 1. Fire / Explosion (Red/Orange dominant)
    red_path = temp_dir / "frame_fire.jpg"
    img_red = Image.new("RGB", (320, 240), color=(240, 50, 20))
    img_red.save(str(red_path))

    # 2. Neon / Cyber (Blue dominant)
    blue_path = temp_dir / "frame_neon.jpg"
    img_blue = Image.new("RGB", (320, 240), color=(20, 80, 240))
    img_blue.save(str(blue_path))

    # 3. Night / Stealth (Dark)
    dark_path = temp_dir / "frame_dark.jpg"
    img_dark = Image.new("RGB", (320, 240), color=(15, 15, 25))
    img_dark.save(str(dark_path))

    yield {
        "fire": red_path,
        "neon": blue_path,
        "dark": dark_path,
    }

    for p in [red_path, blue_path, dark_path]:
        try:
            if p.exists():
                p.unlink()
        except Exception:
            pass


def test_analyze_frame_cv_features(sample_test_frames):
    """Verifies image feature extraction correctly classifies color moods and brightness."""
    fire_feat = analyze_frame_cv_features(sample_test_frames["fire"])
    assert fire_feat["mood"] == "fire_explosion"

    neon_feat = analyze_frame_cv_features(sample_test_frames["neon"])
    assert neon_feat["mood"] == "neon_cyber"

    dark_feat = analyze_frame_cv_features(sample_test_frames["dark"])
    assert dark_feat["mood"] == "night_stealth"
    assert dark_feat["brightness"] < 65


def test_unique_titles_across_clips(sample_test_frames):
    """Verifies consecutive clips from the same live stream receive distinct, non-duplicate titles."""
    stream_title = "PLAYING GTA 6 RIGHT NOW GET IN HERE! 2026-11-20 03:09"
    results = []

    for idx in range(1, 5):
        seo = generate_visual_heuristic_seo(
            cv_features={"mood": "action_balanced", "complexity": "high"},
            source_title=stream_title,
            channel_name="IShowSpeed",
            clip_index=idx,
            start_seconds=idx * 60.0,
            transcript_text="",  # Empty transcript scenario
        )
        results.append(seo)

    # 1. Ensure no title equals the parent stream title
    for r in results:
        assert r["title"] != stream_title
        assert not r["title"].startswith(stream_title[:30])
        assert r["title"].endswith("#Shorts")
        assert len(r["title"]) <= 70

    # 2. Ensure distinct titles across different clip indices
    titles = [r["title"] for r in results]
    assert len(set(titles)) >= 3  # At least 3 unique titles among 4 clips


def test_minimum_five_hashtags_and_rich_tags(sample_test_frames):
    """Verifies that at least 5 viral hashtags are appended in description and 10-15 search tags provided."""
    seo = generate_visual_heuristic_seo(
        cv_features={"mood": "neon_cyber", "complexity": "high"},
        source_title="Turkish GTA 6 Stream - Canli Yayin",
        channel_name="TurkishGamer",
        category="gaming",
        custom_hashtags="#GTA6 #Turkce",
        clip_index=2,
        start_seconds=120.0,
        transcript_text="",
    )

    # Check hashtags in result
    assert "hashtags" in seo
    assert len(seo["hashtags"]) >= 5
    assert "#Shorts" in seo["hashtags"]
    assert "#GTA6" in seo["hashtags"]

    # Check hashtags in description
    assert "Tags:" in seo["description"]
    assert "#Shorts" in seo["description"]
    # Check minimum 5 hashtags in description
    desc_tags = [w for w in seo["description"].split() if w.startswith("#")]
    assert len(desc_tags) >= 5

    # Check search tags
    assert isinstance(seo["tags"], list)
    assert len(seo["tags"]) >= 10
    assert len(seo["tags"]) <= 15


def test_turkish_stream_empty_transcript_handling(sample_test_frames):
    """
    Specifically tests the user scenario:
    Live stream in Turkish with no English transcript.
    Verifies clip gets a creative English hook title, persistent hook headline, and rich tags.
    """
    turkish_stream_title = "GTA 6 CANLI YAYIN! ILK DEFA OYNUYORUZ TURKCE 2026-11-20"
    seo = analyze_clip_vision_sync(
        video_path=str(sample_test_frames["fire"]),
        thumbnail_path=str(sample_test_frames["fire"]),
        source_title=turkish_stream_title,
        channel_name="Mithat",
        category="gaming",
        clip_index=1,
        start_seconds=90.0,
        transcript_text="",  # No transcript available
    )

    # 1. Unique creative title, NOT cloning the Turkish stream title
    assert seo["title"].endswith("#Shorts")
    assert len(seo["title"]) <= 70
    assert seo["title"] != f"{turkish_stream_title[:45]} #Shorts"

    # 2. Persistent On-Screen Hook Headline
    assert "hook_headline" in seo
    assert len(seo["hook_headline"]) > 0
    assert len(seo["hook_headline"]) <= 80

    # 3. Description has at least 5 hashtags
    assert "#Shorts" in seo["description"]
    tags_in_desc = [t for t in seo["description"].split() if t.startswith("#")]
    assert len(tags_in_desc) >= 5

    # 4. Search tags
    assert len(seo["tags"]) >= 8


def test_seo_engine_passes_through_vision_metadata(sample_test_frames):
    """Verifies seo_engine.generate_shorts_seo_sync seamlessly invokes Vision Frame Analysis."""
    seo = generate_shorts_seo_sync(
        transcript_text="",
        source_title="Apex Legends Ranked Grind",
        channel_name="Dattrax",
        category="gaming",
        thumbnail_path=str(sample_test_frames["neon"]),
        clip_index=3,
        start_seconds=180.0,
    )
    assert seo["title"].endswith("#Shorts")
    assert "hook_headline" in seo
    assert len(seo["hashtags"]) >= 5
    assert len(seo["tags"]) >= 10

