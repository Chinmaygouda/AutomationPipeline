"""
backend/services/segmentation.py
================================
Deterministic video segmentation strategies for ClipForge.
Supports fixed target duration splitting and equal division clip count splitting.
"""
import math
import logging

logger = logging.getLogger(__name__)

MAX_EQUAL_SPLIT_CLIPS = 120  # Hard safety cap to allow up to 50 min of 25s clips (48 clips for 20m)


def generate_equal_splits(
    video_duration: float,
    num_clips: int | None = None,
    target_duration: float | None = None
) -> list[dict]:
    """
    Compute deterministic equal-length split boundaries covering the entire source video.

    Semantics:
    1. If video_duration <= 0 or None:
       Raises ValueError.
    2. If target_duration is provided and target_duration > 0:
       - Partitions the entire video from 0.0 to video_duration into consecutive,
         non-overlapping segments of length target_duration.
       - N = ceil(video_duration / target_duration), clamped to MAX_EQUAL_SPLIT_CLIPS.
       - Segments: Part i spans [i * target_duration, min((i + 1) * target_duration, video_duration)].
       - The final segment reaches the exact end of the video (preserving partial remainder).
       - No source content is discarded.
    3. If target_duration is absent (or <= 0):
       - Uses num_clips (capped at MAX_EQUAL_SPLIT_CLIPS, default 3 if absent/invalid).
       - clip_duration = video_duration / N.
       - Divides total video duration evenly into N equal segments from 0.0 to video_duration.

    Returns:
        List of candidate segment dicts with start, end, duration, score=1.0, title.
    """
    if video_duration is None or video_duration <= 0:
        raise ValueError(f"Video duration must be strictly positive, got {video_duration}")

    vid_dur = float(video_duration)

    if target_duration is not None and target_duration > 0:
        target_dur = float(target_duration)
        current_start = 0.0
        intervals = []
        while current_start < vid_dur and len(intervals) < MAX_EQUAL_SPLIT_CLIPS:
            current_end = round(min(current_start + target_dur, vid_dur), 2)
            if current_end <= current_start:
                break
            intervals.append((round(current_start, 2), current_end))
            current_start = current_end
    else:
        if num_clips is not None:
            try:
                parsed_num = int(num_clips)
                n = parsed_num if parsed_num > 0 else 3
            except (ValueError, TypeError):
                n = 3
        else:
            n = 3

        n = min(n, MAX_EQUAL_SPLIT_CLIPS)
        n = max(1, n)
        clip_duration = vid_dur / n
        current_start = 0.0
        intervals = []
        for i in range(n):
            if i == n - 1:
                current_end = round(vid_dur, 2)
            else:
                current_end = round((i + 1) * clip_duration, 2)
            intervals.append((round(current_start, 2), current_end))
            current_start = current_end

    clips = []
    total = len(intervals)
    for i, (start, end) in enumerate(intervals):
        dur = round(end - start, 2)
        if dur <= 0:
            continue
        clips.append({
            "start": round(start, 2),
            "end": round(end, 2),
            "duration": dur,
            "text": "",
            "score": 1.0,
            "title": f"Part {i + 1} of {total}",
            "description": f"Part {i + 1} of {total}",
            "hashtags": "#Shorts #ClipForge",
            "pinned_comment": f"Check out Part {i + 1} of {total}!",
        })

    return clips
