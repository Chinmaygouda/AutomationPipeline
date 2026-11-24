"""
Test Suite for Version 4 Viral Moments Engine
============================================
Validates:
1. Audio prosody & pitch inflection (F0) tracking and telemetry.
2. Hook velocity (0–3s pacing & viral keyword triggers) and zero-lag onset snapping.
3. Dynamic dead-air jump-cutting and silence compression.
4. Dynamic hype zoom punch-in on emotional climax points.
5. Integration with clip scoring and candidate generation.
"""
import pytest
import numpy as np
from pathlib import Path
from unittest.mock import MagicMock, patch

from backend.services.energy_detector import (
    extract_pitch_inflection_curve,
    compute_vocal_prosody_telemetry,
    find_multimodal_climax_points
)
from backend.services.segmentation import (
    calculate_hook_velocity,
    snap_to_zero_lag_speech_onset,
    VIRAL_HOOK_KEYWORDS
)
from backend.services.clip_scorer import (
    score_segment_adaptive,
    build_candidate_windows
)
from backend.services.dead_air_cutter import (
    detect_silent_intervals,
    build_jumpcut_edit_list,
    apply_dead_air_jumpcuts,
    detect_climax_punchin_window,
    apply_dynamic_zoom_punchin,
    process_version4_enhancements
)


def test_compute_vocal_prosody_telemetry():
    """Verify calculation of vocal pitch surge, modulation variation, and inflection score."""
    # Synthetic pitch curve with median 140 Hz and emotional peak of 240 Hz (+100 Hz surge)
    pitch_curve = np.array([135.0, 140.0, 142.0, 240.0, 190.0, 138.0], dtype=np.float32)
    telemetry = compute_vocal_prosody_telemetry(pitch_curve, w_start=0.0, w_end=3.0, step_sec=0.5)

    assert telemetry["pitch_surge_hz"] >= 95.0
    assert telemetry["max_pitch_hz"] == 240.0
    assert telemetry["pitch_variation"] > 25.0
    assert telemetry["pitch_inflection_score"] >= 8.0  # High emotional inflection


def test_compute_vocal_prosody_flat_voice():
    """Verify that monotone, uninflected audio receives baseline prosody score."""
    pitch_curve = np.array([120.0, 120.5, 120.0, 121.0, 120.0], dtype=np.float32)
    telemetry = compute_vocal_prosody_telemetry(pitch_curve, w_start=0.0, w_end=2.5, step_sec=0.5)

    assert telemetry["pitch_surge_hz"] <= 2.0
    assert telemetry["pitch_variation"] < 2.0
    assert telemetry["pitch_inflection_score"] <= 4.0


def test_calculate_hook_velocity_fast_with_trigger():
    """Verify that rapid opening words with viral hooks receive top velocity score."""
    text = "Wait look at this secret door we just opened inside the bunker right now! You will not believe what is buried underneath the floor tiles here!"
    metrics = calculate_hook_velocity(text, duration=10.0)

    assert metrics["has_hook_trigger"] is True
    assert metrics["hook_wpm"] >= 130.0
    assert metrics["hook_velocity_score"] >= 7.5


def test_calculate_hook_velocity_slow_no_trigger():
    """Verify that slow, plodding starts receive lower hook velocity score."""
    text = "Um yeah so today we are doing some regular things..."
    metrics = calculate_hook_velocity(text, duration=25.0)

    assert metrics["has_hook_trigger"] is False
    assert metrics["hook_velocity_score"] <= 5.0


def test_snap_to_zero_lag_speech_onset():
    """Verify that leading dead air >0.15s is trimmed to a tight 80ms buffer."""
    segments = [
        {
            "start": 10.0,
            "end": 20.0,
            "text": "Hello world",
            "words": [
                {"word": "Hello", "start": 10.85, "end": 11.2},
                {"word": "world", "start": 11.25, "end": 11.6}
            ]
        }
    ]
    # Candidate requested starting at 10.0s, but speech starts at 10.85s (0.85s of dead air)
    snapped = snap_to_zero_lag_speech_onset(start_time=10.0, segments=segments, max_pre_roll_pad=0.08)
    assert abs(snapped - 10.77) <= 0.02


def test_build_jumpcut_edit_list():
    """Verify that silences >0.40s are compressed to 0.12s natural breath gaps."""
    # 20-second clip with a 1.5s silence gap from 6.0s to 7.5s
    silences = [(6.0, 7.5)]
    keep_intervals, time_saved = build_jumpcut_edit_list(
        total_duration=20.0,
        silences=silences,
        min_gap_to_cut=0.40,
        breath_pad_sec=0.08,
        target_gap_sec=0.12
    )

    assert len(keep_intervals) == 2
    # Saved approximately 1.5s - 0.12s = 1.38s
    assert 1.2 <= time_saved <= 1.5
    # First chunk ends near 6.08s (with breath pad)
    assert abs(keep_intervals[0][1] - 6.08) <= 0.05
    # Second chunk begins after the shortened breath gap
    assert keep_intervals[1][0] > keep_intervals[0][1]


def test_build_jumpcut_edit_list_no_long_silences():
    """Verify that clips with only tiny pauses (<0.40s) remain completely uncut."""
    silences = [(5.0, 5.2), (10.0, 10.15)]
    keep_intervals, time_saved = build_jumpcut_edit_list(
        total_duration=15.0,
        silences=silences,
        min_gap_to_cut=0.40
    )

    assert len(keep_intervals) == 1
    assert keep_intervals[0] == (0.0, 15.0)
    assert time_saved == 0.0


def test_detect_climax_punchin_window():
    """Verify climax punchin detection pinpoints energy peak."""
    e_curve = np.array([-30.0, -28.0, -29.0, -10.0, -25.0, -29.0] * 10, dtype=np.float32)
    with patch("backend.services.energy_detector.extract_audio_energy_curve", return_value=e_curve), \
         patch("backend.services.energy_detector.extract_pitch_inflection_curve", return_value=None):
        punch_win = detect_climax_punchin_window(Path("dummy.mp4"), clip_duration=25.0)
        assert punch_win is not None
        assert punch_win[0] >= 2.0
        assert punch_win[1] <= 23.0
        assert 0.8 <= (punch_win[1] - punch_win[0]) <= 1.6


def test_score_segment_adaptive_v4_boosts():
    """Verify that Version 4 pitch surge and hook velocity increase adaptive scores."""
    base_score = score_segment_adaptive(
        "Look at this crazy moment!",
        duration=25.0,
        category="gaming",
        energy_boost=2.0,
        num_cuts=2,
        pitch_surge=0.0,
        hook_velocity_score=5.0
    )

    v4_score = score_segment_adaptive(
        "Look at this crazy moment!",
        duration=25.0,
        category="gaming",
        energy_boost=2.0,
        num_cuts=2,
        pitch_surge=50.0,          # Massive pitch scream
        hook_velocity_score=8.5     # High hook velocity
    )

    assert v4_score >= base_score + 5.0


def test_build_candidate_windows_includes_v4_telemetry():
    """Verify that build_candidate_windows populates all Version 4 telemetry metrics."""
    segments = [
        {"start": 0.0, "end": 6.0, "text": "Wait look at this incredible secret door!"},
        {"start": 6.0, "end": 14.0, "text": "We are breaking inside the compound right now."},
        {"start": 14.0, "end": 22.0, "text": "Look at all the gold inside this vault! Wow!"}
    ]
    e_curve = np.array([-20.0] * 50, dtype=np.float32)
    p_curve = np.array([150.0, 160.0, 220.0, 150.0] * 12, dtype=np.float32)

    candidates = build_candidate_windows(
        segments=segments,
        min_dur=15,
        max_dur=30,
        energy_curve=e_curve,
        pitch_curve=p_curve
    )

    assert len(candidates) > 0
    top = candidates[0]
    assert "pitch_surge_hz" in top
    assert "pitch_inflection_score" in top
    assert "hook_wpm" in top
    assert "hook_velocity_score" in top
    assert top["has_hook_trigger"] is True
    assert top["hook_velocity_score"] >= 5.0
