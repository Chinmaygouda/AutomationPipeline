"""
Unit tests for deterministic equal split video segmentation with full source coverage.
Verifies exact specifications:
- Full timeline partitioning from 0.0 to D: N = ceil(D / L)
- Final segment reaches D, preserving remainder (no footage discarded)
- Invariants: starts at 0, zero gaps, zero overlaps, ends at D, duration > 0
- Exact segment counts table from specification:
    * 60s @ 25s -> 3 segments
    * 120s @ 25s -> 5 segments
    * 240s @ 25s -> 10 segments (9 x 25s + 1 x 15s)
    * 360s @ 25s -> 15 segments (14 x 25s + 1 x 10s)
    * 600s @ 25s -> 24 segments
    * 1200s @ 25s -> 48 segments
    * 240s @ 20s -> 12 segments
- Source shorter than target duration generates 1 valid clip
- Safety cap at MAX_EQUAL_SPLIT_CLIPS = 120
- Absent target duration divides evenly by num_clips
- Validation of video duration
"""
import pytest
import math
from backend.services.segmentation import generate_equal_splits, MAX_EQUAL_SPLIT_CLIPS


def verify_equal_split_invariants(splits: list[dict], source_duration: float):
    """Assert all mathematical invariants defined in the specification."""
    assert len(splits) > 0, "Must produce at least one segment"
    # Invariant 1: First segment starts at 0.0
    assert splits[0]["start"] == 0.0, f"First segment must start at 0.0, got {splits[0]['start']}"
    # Invariant 2 & 3: No gaps, no overlaps, consecutive continuity
    for i in range(len(splits) - 1):
        assert splits[i]["end"] == splits[i + 1]["start"], (
            f"Segment {i} end ({splits[i]['end']}) must match segment {i+1} start ({splits[i+1]['start']})"
        )
    # Invariant 4: Final segment reaches source duration exactly
    assert splits[-1]["end"] == source_duration, (
        f"Final segment end ({splits[-1]['end']}) must equal source duration ({source_duration})"
    )
    # Invariant 5: All segments have strictly positive duration
    for s in splits:
        assert s["duration"] > 0, f"Segment duration must be positive, got {s['duration']}"
        assert round(s["end"] - s["start"], 2) == s["duration"]
    # Invariant 6: Sum of segment durations equals source duration
    total_duration = round(sum(s["duration"] for s in splits), 2)
    assert total_duration == round(source_duration, 2), (
        f"Sum of durations ({total_duration}) must equal source duration ({source_duration})"
    )


def test_source_shorter_than_target_duration():
    """Video duration 30s with target duration 60s -> exactly 1 clip [0, 30]."""
    splits = generate_equal_splits(video_duration=30.0, target_duration=60.0)
    assert len(splits) == 1
    assert splits[0]["start"] == 0.0
    assert splits[0]["end"] == 30.0
    assert splits[0]["duration"] == 30.0
    assert splits[0]["score"] == 1.0
    assert splits[0]["title"] == "Part 1 of 1"
    verify_equal_split_invariants(splits, 30.0)


@pytest.mark.parametrize("video_dur, target_dur, expected_count, last_segment_dur", [
    (60.0, 25.0, 3, 10.0),      # 2 full 25s + 1 final 10s
    (120.0, 25.0, 5, 20.0),     # 4 full 25s + 1 final 20s
    (240.0, 25.0, 10, 15.0),    # 9 full 25s + 1 final 15s (User example)
    (360.0, 25.0, 15, 10.0),    # 14 full 25s + 1 final 10s
    (600.0, 25.0, 24, 25.0),    # 24 full 25s
    (1200.0, 25.0, 48, 25.0),   # 48 full 25s
    (240.0, 20.0, 12, 20.0),    # 12 full 20s
    (125.0, 30.0, 5, 5.0),      # 4 full 30s + 1 final 5s
])
def test_specification_segment_counts_table(video_dur, target_dur, expected_count, last_segment_dur):
    """Verify exact segment counts and final segment durations from the user specification table."""
    splits = generate_equal_splits(video_duration=video_dur, target_duration=target_dur)
    assert len(splits) == expected_count, f"Expected {expected_count} splits for {video_dur}s @ {target_dur}s, got {len(splits)}"
    assert splits[-1]["duration"] == last_segment_dur
    assert splits[-1]["end"] == video_dur
    assert splits[-1]["title"] == f"Part {expected_count} of {expected_count}"
    verify_equal_split_invariants(splits, video_dur)


def test_four_minute_video_ten_clips():
    """Detailed verification of the 4-minute (240s) video with 25s target duration producing 10 clips."""
    splits = generate_equal_splits(video_duration=240.0, target_duration=25.0)
    assert len(splits) == 10
    for i in range(9):
        assert splits[i]["start"] == i * 25.0
        assert splits[i]["end"] == (i + 1) * 25.0
        assert splits[i]["duration"] == 25.0
        assert splits[i]["title"] == f"Part {i+1} of 10"
        assert splits[i]["score"] == 1.0

    # 10th segment: [225.0, 240.0], duration 15.0s
    assert splits[9]["start"] == 225.0
    assert splits[9]["end"] == 240.0
    assert splits[9]["duration"] == 15.0
    assert splits[9]["title"] == "Part 10 of 10"
    verify_equal_split_invariants(splits, 240.0)


def test_safety_cap_max_clips():
    """Video duration 3600s with target duration 25s -> capped at MAX_EQUAL_SPLIT_CLIPS (120 clips)."""
    splits = generate_equal_splits(video_duration=3600.0, target_duration=25.0)
    assert len(splits) == MAX_EQUAL_SPLIT_CLIPS
    assert len(splits) == 120
    assert splits[0]["start"] == 0.0
    assert splits[-1]["end"] == 120 * 25.0
    assert splits[-1]["title"] == "Part 120 of 120"


def test_absent_target_duration_divides_evenly():
    """Video duration 120s with num_clips 4 and no target duration -> 4 equal 30s clips."""
    splits = generate_equal_splits(video_duration=120.0, num_clips=4, target_duration=None)
    assert len(splits) == 4
    assert splits[0]["start"] == 0.0 and splits[0]["end"] == 30.0
    assert splits[1]["start"] == 30.0 and splits[1]["end"] == 60.0
    assert splits[2]["start"] == 60.0 and splits[2]["end"] == 90.0
    assert splits[3]["start"] == 90.0 and splits[3]["end"] == 120.0
    verify_equal_split_invariants(splits, 120.0)


def test_invalid_duration_raises():
    """Zero or negative video duration raises ValueError."""
    with pytest.raises(ValueError):
        generate_equal_splits(video_duration=0.0)
    with pytest.raises(ValueError):
        generate_equal_splits(video_duration=-10.0)
