"""
Tests for ClipForge Kinetic Viral Captions Generator (pysubs2/libass architecture).
Verifies:
- All 6 preset styles generate correct ASS styles and font declarations.
- Micro-chunking (1-3 words max per on-screen burst).
- Kinetic scale pop transforms (\t and \fscx/\fscy tags).
- Contextual emoji injection for emotional keywords.
- Graceful interpolation when word timestamps are absent.
- Custom layout adjustments (scale and vertical margin).
"""

import pytest
from backend.api.routes.captions import (
    generate_ass_subtitles,
    _chunk_words_list,
    _get_word_emoji,
    format_ass_time
)


def test_format_ass_time():
    assert format_ass_time(0.0) == "0:00:00.00"
    assert format_ass_time(65.5) == "0:01:05.50"
    assert format_ass_time(3661.25) == "1:01:01.25"


def test_emoji_keyword_detection():
    assert _get_word_emoji("CRAZY") == "😱"
    assert _get_word_emoji("fire!") == "🔥"
    assert _get_word_emoji("GTA") == "🎮"
    assert _get_word_emoji("WINNER") == "🏆"
    assert _get_word_emoji("car") == "🚗"
    assert _get_word_emoji("turbo") == "🏎️"
    assert _get_word_emoji("clutch") == "🎯"
    assert _get_word_emoji("million") == "💰"
    assert _get_word_emoji("mindblown") == "🤯"
    assert _get_word_emoji("regular") == ""


def test_micro_chunk_words_list():
    words = [
        {"word": "WE", "start": 0.0, "end": 0.3},
        {"word": "FOUND", "start": 0.3, "end": 0.7},
        {"word": "A", "start": 0.7, "end": 0.9},
        {"word": "SECRET", "start": 0.9, "end": 1.4},
        {"word": "CAR", "start": 1.4, "end": 1.8},
        {"word": "TODAY", "start": 1.8, "end": 2.2},
    ]
    chunks = _chunk_words_list(words, max_words_per_chunk=2, max_chars=16)
    assert len(chunks) == 3
    assert [w["word"] for w in chunks[0]] == ["WE", "FOUND"]
    assert [w["word"] for w in chunks[1]] == ["A", "SECRET"]
    assert [w["word"] for w in chunks[2]] == ["CAR", "TODAY"]


def test_hormozi_kinetic_captions():
    blocks = [
        {
            "start": 0.0,
            "end": 2.0,
            "words": [
                {"word": "THIS", "start": 0.0, "end": 0.5},
                {"word": "IS", "start": 0.5, "end": 0.9},
                {"word": "CRAZY", "start": 0.9, "end": 1.5},
                {"word": "GAMEPLAY", "start": 1.5, "end": 2.0},
            ]
        }
    ]
    ass_text = generate_ass_subtitles(blocks, preset_style="hormozi")
    
    assert "[Script Info]" in ass_text
    assert "PlayResX: 1080" in ass_text
    assert "PlayResY: 1920" in ass_text
    assert "Montserrat" in ass_text
    # Verify kinetic bounce transform tags
    assert r"\t(0,60,\fscx118\fscy118)\t(60,130,\fscx100\fscy100)" in ass_text
    # Verify emoji injection on keyword CRAZY
    assert "😱" in ass_text
    # Verify dialogue line count: 4 words in 2-word chunks = 4 timed dialogue lines
    dialogue_lines = [l for l in ass_text.splitlines() if l.startswith("Dialogue:")]
    assert len(dialogue_lines) == 4


def test_all_six_preset_styles():
    presets = ["hormozi", "mrbeast", "devin", "neon", "bold_stroke", "clean_minimal"]
    blocks = [
        {
            "text": "QUICK TEST",
            "start": 0.0,
            "end": 1.0,
            "words": [
                {"word": "QUICK", "start": 0.0, "end": 0.5},
                {"word": "TEST", "start": 0.5, "end": 1.0},
            ]
        }
    ]
    for p in presets:
        ass = generate_ass_subtitles(blocks, preset_style=p)
        assert "[V4+ Styles]" in ass
        assert "Style: Default" in ass
        assert "Dialogue: 0," in ass
        if p == "mrbeast":
            assert "Bangers" in ass
            assert r"\fscx122" in ass
        elif p == "neon":
            assert "Anton" in ass
        elif p == "bold_stroke":
            assert "Impact" in ass


def test_graceful_fallback_when_words_missing():
    blocks = [
        {
            "text": "NO WORD TIMESTAMPS AVAILABLE HERE",
            "start": 10.0,
            "end": 13.0
        }
    ]
    ass = generate_ass_subtitles(blocks, preset_style="hormozi")
    dialogues = [l for l in ass.splitlines() if l.startswith("Dialogue:")]
    # 5 words chunked into 2-word chunks should still generate kinetic timed dialogue events
    assert len(dialogues) == 5
    assert r"\fscx118" in ass


def test_layout_scale_and_norm_y():
    blocks = [{"text": "TEST", "start": 0.0, "end": 1.0, "words": [{"word": "TEST", "start": 0.0, "end": 1.0}]}]
    layout = {"scale": 1.5, "normY": 0.8}
    ass = generate_ass_subtitles(blocks, preset_style="hormozi", layout=layout)
    # Default 82 * 1.5 = 123
    assert ",123," in ass
    # margin_v: (1.0 - 0.8) * 1920 = 384
    assert ",384,1" in ass


def test_hook_headline_persistent_overlay_ass():
    from backend.api.routes.captions import format_hook_ass_text

    # Test line break formatting for long viral headlines
    long_hook = "Speed can't believe GTA Added Speed's Family Shop in the Game 🤯🔥"
    formatted = format_hook_ass_text(long_hook, max_chars_per_line=34)
    assert r"\N" in formatted

    short_hook = "Chicken fight in GTA 6 😭"
    assert format_hook_ass_text(short_hook) == short_hook

    # Test ASS script generation with HookWhiteBanner
    blocks = [{"text": "LOOK AT THAT", "start": 0.0, "end": 2.0}]
    ass_white = generate_ass_subtitles(
        blocks=blocks,
        preset_style="hormozi",
        hook_headline=long_hook,
        hook_style="white_banner",
        clip_duration=45.0,
    )
    assert "Style: HookWhiteBanner" in ass_white
    assert "Dialogue: 1,0:00:00.00,0:00:45.00,HookWhiteBanner" in ass_white

    # Test ASS script generation with HookTopClean
    ass_clean = generate_ass_subtitles(
        blocks=[],
        hook_headline="Realistic game 🥀",
        hook_style="top_clean",
        clip_duration=30.0,
    )
    assert "Style: HookTopClean" in ass_clean
    assert "Dialogue: 1,0:00:00.00,0:00:30.00,HookTopClean,,0,0,0,,Realistic game 🥀" in ass_clean

