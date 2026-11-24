"""
Tests for Semantic Story-Arc Candidate Framing and Telemetry-Enriched LLM Scoring Context.
Verifies:
1. Reconstruct coherent sentence units from transcript segments/words using terminal punctuation ('.', '!', '?').
2. Classify narrative roles (Setup, Build-up, Payoff).
3. Disallow sentences beginning with coordinating conjunctions ("and", "but", "so", "or") as Setup start boundaries.
4. Form candidate narrative story-arc windows within [min_dur, max_dur].
5. Pause snapping on story-arc boundaries.
6. Extraction of acoustic loudness telemetry (db_surge, peak_db), speech pacing (wpm), and visual pacing (scene_cuts, cuts_per_minute).
7. Telemetry injection into LLM scoring prompt.
"""
import pytest
import numpy as np
from unittest.mock import AsyncMock, patch

from backend.services.segmentation import (
    generate_semantic_story_arcs,
    _reconstruct_sentence_units,
    DISALLOWED_SETUP_CONJUNCTIONS
)
from backend.services.clip_scorer import (
    build_candidate_windows,
    ai_score_candidates,
    ClipCandidate
)
from backend.services.energy_detector import snap_to_nearest_pause


def test_sentence_unit_reconstruction_with_word_timestamps():
    """Sentence units are correctly reconstructed from word timestamps across segments."""
    segments = [
        {
            "start": 0.0,
            "end": 6.0,
            "text": "Have you ever wondered how planes fly? The wings create lift.",
            "words": [
                {"word": "Have", "start": 0.0, "end": 0.5},
                {"word": "you", "start": 0.5, "end": 0.8},
                {"word": "ever", "start": 0.8, "end": 1.2},
                {"word": "wondered", "start": 1.2, "end": 1.8},
                {"word": "how", "start": 1.8, "end": 2.1},
                {"word": "planes", "start": 2.1, "end": 2.6},
                {"word": "fly?", "start": 2.6, "end": 3.2},
                {"word": "The", "start": 3.4, "end": 3.7},
                {"word": "wings", "start": 3.7, "end": 4.2},
                {"word": "create", "start": 4.2, "end": 4.8},
                {"word": "lift.", "start": 4.8, "end": 5.5},
            ]
        }
    ]

    sentences = _reconstruct_sentence_units(segments)
    assert len(sentences) == 2
    assert sentences[0]["text"] == "Have you ever wondered how planes fly?"
    assert sentences[0]["start"] == 0.0
    assert sentences[0]["end"] == 3.2
    assert sentences[0]["can_be_setup"] is True
    assert sentences[0]["narrative_role"] == "setup"

    assert sentences[1]["text"] == "The wings create lift."
    assert sentences[1]["start"] == 3.4
    assert sentences[1]["end"] == 5.5
    assert sentences[1]["can_be_setup"] is True


def test_sentence_unit_reconstruction_without_word_timestamps():
    """Sentence units are correctly reconstructed from segment text and terminal punctuation."""
    segments = [
        {"start": 0.0, "end": 4.0, "text": "This is a great discovery that we made"},
        {"start": 4.0, "end": 8.0, "text": "after months of research! It changed everything."},
    ]

    sentences = _reconstruct_sentence_units(segments)
    assert len(sentences) == 2
    # First sentence crosses segment boundary and ends at 'research!'
    assert "This is a great discovery that we made after months of research!" in sentences[0]["text"]
    assert "It changed everything." in sentences[1]["text"]


def test_disallow_coordinating_conjunctions_as_setup_start():
    """Sentences starting with 'and', 'but', 'so', 'or' are disallowed as Setup boundaries."""
    test_cases = [
        ("And then the engine completely stalled.", False),
        ("But we did not give up yet.", False),
        ("So here is what we decided to do next.", False),
        ("Or you can choose the second option.", False),
        ("Why did the mission succeed against all odds?", True),
        ("Imagine waking up in a completely empty city.", True),
        ("The secret to high performance is consistency.", True),
    ]

    for text, expected_can_be_setup in test_cases:
        sentences = _reconstruct_sentence_units([{"start": 0.0, "end": 5.0, "text": text}])
        assert len(sentences) == 1
        assert sentences[0]["can_be_setup"] == expected_can_be_setup, (
            f"Sentence '{text}' expected can_be_setup={expected_can_be_setup}, got {sentences[0]['can_be_setup']}"
        )


def test_generate_semantic_story_arcs_structure():
    """Story arcs group Setup -> Build-up -> Payoff within [min_dur, max_dur]."""
    segments = [
        # Sentence 1 (0-6s): Setup
        {"start": 0.0, "end": 6.0, "text": "Why do millions of people fail their new year resolutions every year?"},
        # Sentence 2 (6-14s): Build-up
        {"start": 6.0, "end": 14.0, "text": "Psychologists tracked thousands of subjects and discovered that motivation fades within twelve days."},
        # Sentence 3 (14-22s): Build-up
        {"start": 14.0, "end": 22.0, "text": "Without daily environment design, old habits inevitably take back control."},
        # Sentence 4 (22-28s): Payoff
        {"start": 22.0, "end": 28.0, "text": "The only proven secret is friction reduction, and that is how you win!"},
        # Sentence 5 (28-34s): Starts with 'And' -> disallowed as Setup
        {"start": 28.0, "end": 34.0, "text": "And remember to subscribe for more tips."},
    ]

    arcs = generate_semantic_story_arcs(segments, min_dur=15.0, max_dur=35.0)
    assert len(arcs) > 0, "Expected at least one valid story arc"

    # Find the complete story arc ending at the payoff sentence
    full_arc = next((a for a in arcs if "how you win!" in a["payoff"]), None)
    assert full_arc is not None, "Expected story arc ending in payoff"
    assert full_arc["start"] == 0.0
    assert full_arc["end"] == 28.0
    assert full_arc["duration"] == 28.0
    assert "Why do millions of people fail" in full_arc["setup"]
    assert "how you win!" in full_arc["payoff"]
    assert "Setup -> Build-up -> Payoff" in full_arc["narrative_structure"]
    assert full_arc["story_arc"] is True

    # Ensure no arc starts with the sentence starting with 'And'
    for arc in arcs:
        assert not arc["setup"].startswith("And remember"), "Arc should not start with coordinating conjunction"


def test_story_arc_breath_pause_snapping():
    """Semantic story-arc boundaries are cleanly snapped to breath pauses without cutting speech."""
    segments = [
        {"start": 1.2, "end": 7.0, "text": "How do rockets escape Earth's massive gravity?"},
        {"start": 7.0, "end": 15.0, "text": "They must burn tons of propellant to reach escape velocity."},
        {"start": 15.0, "end": 22.0, "text": "Once they hit eleven kilometers per second, they break free into orbit!"},
    ]

    # Pauses at 0.5s-1.0s (before setup) and 22.2s-23.0s (after payoff)
    pauses = [(0.5, 1.0), (22.2, 23.0)]

    snapped_start = snap_to_nearest_pause(1.2, pauses, max_drift_sec=3.0, prefer_end=False)
    snapped_end = snap_to_nearest_pause(22.0, pauses, max_drift_sec=3.0, prefer_end=True)

    assert 0.5 <= snapped_start <= 1.0, f"Expected start to snap to pre-setup breath pause, got {snapped_start}"
    assert 22.2 <= snapped_end <= 23.0, f"Expected end to snap to post-payoff breath pause, got {snapped_end}"


def test_telemetry_extraction_in_candidate_windows():
    """Acoustic loudness, speech pacing (WPM), and visual pacing are extracted and attached to candidates."""
    segments = [
        {"start": 0.0, "end": 7.0, "text": "What is the fastest land animal in the world today?"},
        {"start": 7.0, "end": 14.0, "text": "The cheetah can accelerate from zero to sixty miles per hour in three seconds."},
        {"start": 14.0, "end": 20.0, "text": "That is faster than most high performance sports cars!"},
    ]

    # Synthetic energy curve: baseline median ~ -24 dB, peak surge at 10.0s (index 20) reaching -12 dB (+12 dB surge)
    energy_curve = np.full(50, -24.0)
    energy_curve[20] = -12.0  # Peak at 10.0s

    scenes = [(2.0, 5.0), (8.0, 11.0), (14.0, 18.0)]  # 3 scene cuts

    candidates = build_candidate_windows(
        segments,
        min_dur=15,
        max_dur=30,
        scenes=scenes,
        category="general",
        energy_curve=energy_curve
    )

    assert len(candidates) > 0
    top_c = candidates[0]

    # Verify telemetry attributes exist and have valid values
    assert "db_surge" in top_c
    assert "peak_db" in top_c
    assert "wpm" in top_c
    assert "scene_cuts" in top_c
    assert "cuts_per_minute" in top_c

    assert isinstance(top_c["db_surge"], float)
    assert isinstance(top_c["peak_db"], float)
    assert isinstance(top_c["wpm"], float)
    assert isinstance(top_c["scene_cuts"], int)
    assert isinstance(top_c["cuts_per_minute"], float)

    # In our window (0-20s), peak at -12.0 dB vs baseline -24.0 dB gives ~+12.0 dB surge
    assert top_c["db_surge"] >= 10.0, f"Expected surge >= 10 dB, got {top_c['db_surge']}"
    assert top_c["wpm"] > 50.0, f"Expected realistic WPM, got {top_c['wpm']}"
    assert top_c["scene_cuts"] >= 2, f"Expected at least 2 cuts in window, got {top_c['scene_cuts']}"


@pytest.mark.asyncio
async def test_telemetry_prompt_injection_in_ai_score_candidates():
    """Candidate telemetry metrics are injected into LLM segment prompt and multimodal instructions exist."""
    candidates = [
        {
            "start": 0.0,
            "end": 20.0,
            "duration": 20.0,
            "text": "Why do stars twinkle? Earth's turbulent atmosphere bends starlight continuously.",
            "heuristic_score": 15.0,
            "db_surge": 7.5,
            "peak_db": -14.2,
            "wpm": 145.0,
            "scene_cuts": 3,
            "cuts_per_minute": 9.0,
        }
    ]

    captured_prompt = None

    async def mock_route_and_generate(prompt: str) -> str:
        nonlocal captured_prompt
        captured_prompt = prompt
        return """[
            {
                "segment_index": 1,
                "viral_score": 9.0,
                "title": "Why Stars Actually Twinkle ✨",
                "reason": "Clear curiosity hook with strong pacing",
                "description": "Learn the atmospheric physics behind why stars twinkle in the night sky with stunning visual proof.",
                "hashtags": "#Astronomy #SpaceScience #Physics #Stars",
                "pinned_comment": "Did you know planets don't twinkle like stars do?"
            }
        ]"""

    with patch("backend.services.clip_scorer.route_and_generate", side_effect=mock_route_and_generate):
        scored = await ai_score_candidates(candidates, top_n=1, min_dur=15, max_dur=60)

    assert len(scored) == 1
    assert captured_prompt is not None

    # Verify telemetry string injection into the prompt
    assert "Loudness: +7.5 dB surge (peak -14.2 dB)" in captured_prompt
    assert "Pacing: 145.0 WPM" in captured_prompt
    assert "Visual: 3 cuts (9.0/min)" in captured_prompt

    # Verify multimodal delivery instructions in prompt
    assert "MULTIMODAL TELEMETRY" in captured_prompt
    assert "acoustic delivery energy" in captured_prompt.lower()


@pytest.mark.asyncio
async def test_neutralized_endpoints_return_deprecated_response():
    """Execution endpoints for /sfx-apply, /broll-apply, /hook/plan, /hook/apply return applied=False without dispatching Celery tasks."""
    from backend.main import app
    from backend.models.database import get_db
    from httpx import ASGITransport, AsyncClient
    from unittest.mock import MagicMock

    mock_clip = MagicMock()
    mock_clip.id = "test_clip_123"

    mock_db = AsyncMock()
    mock_result = MagicMock()
    mock_result.scalar_one_or_none.return_value = mock_clip
    mock_db.execute.return_value = mock_result

    app.dependency_overrides[get_db] = lambda: mock_db
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. POST /api/clips/{id}/sfx-apply
            resp_sfx = await client.post("/api/clips/test_clip_123/sfx-apply", json={})
            assert resp_sfx.status_code == 200
            assert resp_sfx.json() == {"applied": False, "message": "Feature removed/deprecated"}

            # 2. POST /api/clips/{id}/broll-apply
            resp_broll = await client.post("/api/clips/test_clip_123/broll-apply", json={})
            assert resp_broll.status_code == 200
            assert resp_broll.json() == {"applied": False, "message": "Feature removed/deprecated"}

            # 3. POST /api/clips/{id}/hook/plan
            resp_hook_plan = await client.post("/api/clips/test_clip_123/hook/plan")
            assert resp_hook_plan.status_code == 200
            assert resp_hook_plan.json() == {"applied": False, "message": "Feature removed/deprecated"}

            # 4. POST /api/clips/{id}/hook/apply
            resp_hook_apply = await client.post("/api/clips/test_clip_123/hook/apply", json={})
            assert resp_hook_apply.status_code == 200
            assert resp_hook_apply.json() == {"applied": False, "message": "Feature removed/deprecated"}
    finally:
        app.dependency_overrides.clear()

