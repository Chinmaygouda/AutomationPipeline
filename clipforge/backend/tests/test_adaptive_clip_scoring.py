"""
Unit and Integration tests for Adaptive Multimodal Moment Detection Engine.
Verifies genre-adaptive scoring (Gaming loudness & action, News lexical density & facts, Podcast Q&A),
acoustic speech pause snapping, and deterministic zero-cloud fallback.
"""
import pytest
import numpy as np
from pathlib import Path
from backend.services.clip_scorer import (
    score_segment_adaptive,
    score_segment_heuristic,
    build_candidate_windows,
    _heuristic_fallback,
    ClipCandidate
)
from backend.services.energy_detector import (
    snap_to_nearest_pause,
    find_prominent_energy_peaks
)


def test_gaming_loudness_and_action_scoring():
    """Gaming moments with high loudness energy and action keywords must score significantly higher than idle chatter."""
    idle_chatter = "So anyway guys I was thinking about what to eat for lunch today maybe pizza or burgers."
    action_moment = "OMG watch this clutch! Bro police is right behind us! Kill them now! Haha let's go!"

    # Idle chatter with flat audio energy (energy_boost = 0.0, num_cuts = 0)
    chatter_score = score_segment_adaptive(idle_chatter, duration=30.0, category="gaming", energy_boost=0.0, num_cuts=0)

    # Action moment with scream/shout loudness spike (energy_boost = 8.0, num_cuts = 4)
    action_score = score_segment_adaptive(action_moment, duration=30.0, category="gaming", energy_boost=8.0, num_cuts=4)

    assert action_score > chatter_score + 10.0, f"Action moment ({action_score}) should vastly exceed chatter ({chatter_score})"


def test_news_educational_lexical_density_scoring():
    """News and educational content must score high based on facts, numbers, currency, and journalistic hooks without screams."""
    news_announcement = (
        "Breaking reports from Washington reveal that Treasury officials confirmed a $4.5 billion investment in renewable infrastructure today. "
        "The historic decision marks a major shift according to official sources."
    )
    casual_conversation = (
        "Yeah like you know I guess things are happening around town and people are talking about stuff but nobody really knows for sure."
    )

    # Both have 0 energy boost (no screaming)
    news_score = score_segment_adaptive(news_announcement, duration=35.0, category="news", energy_boost=0.0, num_cuts=1)
    casual_score = score_segment_adaptive(casual_conversation, duration=35.0, category="news", energy_boost=0.0, num_cuts=1)

    assert news_score > casual_score + 5.0, f"News announcement ({news_score}) must outscore casual rambling ({casual_score})"


def test_podcast_dialogue_question_scoring():
    """Podcast moments with profound questions and perspective hooks must score high."""
    podcast_moment = (
        "Tell me, why did you decide to walk away from everything at the peak of your career? "
        "What was the deepest lesson and biggest regret from that entire journey?"
    )
    monologue = (
        "And then Tuesday came around, so I went to the store and bought some groceries, and then Wednesday was pretty much the same."
    )

    pod_score = score_segment_adaptive(podcast_moment, duration=30.0, category="podcast", energy_boost=0.0)
    mono_score = score_segment_adaptive(monologue, duration=30.0, category="podcast", energy_boost=0.0)

    assert pod_score > mono_score + 6.0, f"Podcast question moment ({pod_score}) must outscore mundane monologue ({mono_score})"


def test_speech_pause_snapping():
    """Acoustic pause snapping must shift candidate boundaries to silence gaps instead of cutting mid-speech."""
    # Speech gaps at 4.5s-5.0s, 19.8s-20.4s, 34.6s-35.2s
    pauses = [(4.5, 5.0), (19.8, 20.4), (34.6, 35.2)]

    # Target cut at 20.0s (in middle of pause) -> snaps to pause start/end
    snapped_start = snap_to_nearest_pause(20.1, pauses, max_drift_sec=2.0, prefer_end=False)
    assert 19.8 <= snapped_start <= 20.4, f"Expected start to snap to pause boundary, got {snapped_start}"

    snapped_end = snap_to_nearest_pause(34.8, pauses, max_drift_sec=2.0, prefer_end=True)
    assert 34.6 <= snapped_end <= 35.2, f"Expected end to snap to pause boundary, got {snapped_end}"

    # Target far from any pause (e.g. 10.0s) should not drift beyond max_drift_sec
    far_snap = snap_to_nearest_pause(10.0, pauses, max_drift_sec=1.5)
    assert far_snap == 10.0


def test_heuristic_fallback_ranking_and_metadata():
    """Deterministic fallback must rank by multimodal adaptive score and generate clean titles."""
    candidates = [
        {
            "start": 10.0,
            "end": 40.0,
            "duration": 30.0,
            "text": "Uh yeah so nothing much is happening right now just walking around.",
            "heuristic_score": 4.5
        },
        {
            "start": 50.0,
            "end": 85.0,
            "duration": 35.0,
            "text": "OMG watch this insane stunt! Look at the helicopter crash! Win!",
            "heuristic_score": 19.5
        },
        {
            "start": 100.0,
            "end": 135.0,
            "duration": 35.0,
            "text": "Breaking news: Officials confirmed the major $2 billion project today.",
            "heuristic_score": 14.0
        }
    ]

    selected = _heuristic_fallback(candidates, top_n=2)
    assert len(selected) == 2
    # First clip must be the highest scoring (19.5)
    assert selected[0].score == 19.5
    assert "OMG watch this insane stunt" in selected[0].title
    assert selected[0].hashtags.startswith("#Shorts")
    # Second clip must be the 14.0 one
    assert selected[1].score == 14.0


def test_punchy_short_clip_beats_bloated_superset():
    """
    High-retention verification:
    A punchy 20s highlight must have higher density score and win over
    a bloated 58s candidate that starts at the same moment but adds dead filler.
    """
    # 20s highlight: high energy, punchline, action
    highlight_text = "OMG watch this clutch! Police is right behind us! Kill them now! Haha let's go!"
    # 58s bloated version: same highlight plus 38s of flat driving chatter
    filler_text = highlight_text + " So anyway guys we are driving down the street. It is pretty quiet now. Nothing is really going on. Where are we heading next? Maybe to the store."

    score_20s = score_segment_adaptive(highlight_text, duration=20.0, category="gaming", energy_boost=8.0, num_cuts=3)
    score_58s = score_segment_adaptive(filler_text, duration=58.0, category="gaming", energy_boost=8.0, num_cuts=6)

    # Calculate density scores matching build_candidate_windows
    density_20s = round((score_20s / (20.0 ** 0.6)) * (30.0 ** 0.6), 2)
    density_58s = round((score_58s / (58.0 ** 0.6)) * (30.0 ** 0.6), 2)

    assert density_20s > density_58s, (
        f"Punchy 20s clip density ({density_20s}) must exceed bloated 58s clip density ({density_58s})"
    )

