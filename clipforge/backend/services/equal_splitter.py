"""
equal_splitter.py
=================
Generates equally-sized clip segments from a video.

Splits total video duration into N equal parts using ffprobe to measure
duration, then returns clip boundary tuples. The actual cutting is handled
by the same existing cut_clip / reframe / caption pipeline used by AI clips.
"""

import asyncio
import logging
import subprocess
import json
from pathlib import Path

logger = logging.getLogger("clipforge.equal_splitter")


def get_video_duration(video_path: Path) -> float:
    """Use ffprobe to get the exact video duration in seconds."""
    try:
        result = subprocess.run(
            [
                "ffprobe", "-v", "quiet",
                "-print_format", "json",
                "-show_format",
                str(video_path),
            ],
            capture_output=True, text=True, timeout=30,
        )
        data = json.loads(result.stdout)
        return float(data["format"]["duration"])
    except Exception as exc:
        logger.error(f"[EqualSplitter] ffprobe failed: {exc}")
        # Fallback: try streams
        try:
            result = subprocess.run(
                ["ffprobe", "-v", "quiet", "-print_format", "json",
                 "-show_streams", str(video_path)],
                capture_output=True, text=True, timeout=30,
            )
            data = json.loads(result.stdout)
            for stream in data.get("streams", []):
                if stream.get("codec_type") == "video" and stream.get("duration"):
                    return float(stream["duration"])
        except Exception:
            pass
        return 0.0


def generate_equal_split_segments(
    video_path: Path,
    clip_count: int,
) -> list[dict]:
    """
    Compute equal-split clip boundaries for a video.

    Args:
        video_path: Path to the source video file.
        clip_count: Number of equal clips to generate.

    Returns:
        List of dicts with keys:
            start   (float)  – start time in seconds
            end     (float)  – end time in seconds
            title   (str)    – auto-generated title for this segment
            text    (str)    – empty string (transcript will be generated later)
            score   (float)  – neutral score (equal split has no AI scoring)
            duration (float) – segment duration in seconds
    """
    if clip_count <= 0:
        raise ValueError("clip_count must be >= 1")

    total_duration = get_video_duration(video_path)
    if total_duration <= 0:
        raise RuntimeError(
            f"Could not determine duration for video: {video_path}. "
            "Ensure the file is valid and ffprobe is installed."
        )

    logger.info(
        f"[EqualSplitter] Video duration: {total_duration:.2f}s, "
        f"splitting into {clip_count} equal clip(s)."
    )

    segment_duration = total_duration / clip_count
    segments = []

    for i in range(clip_count):
        start = i * segment_duration
        # Last segment goes to the very end to avoid float rounding gaps
        end = total_duration if i == clip_count - 1 else (i + 1) * segment_duration
        actual_duration = end - start
        minutes = int(start // 60)
        seconds = int(start % 60)
        title = f"Segment {i + 1} ({minutes:02d}:{seconds:02d})"

        segments.append({
            "start": round(start, 3),
            "end": round(end, 3),
            "duration": round(actual_duration, 3),
            "title": title,
            "text": "",       # transcript segment populated later by transcriber
            "score": 5.0,     # neutral score — equal split clips have no AI scoring
            "description": "",
            "hashtags": "",
            "pinned_comment": "",
        })
        logger.info(
            f"[EqualSplitter]  Segment {i+1}/{clip_count}: "
            f"{start:.2f}s → {end:.2f}s ({actual_duration:.2f}s)"
        )

    return segments
