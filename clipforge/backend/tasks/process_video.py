"""
Main Celery Pipeline Task — orchestrates the full video → clips workflow
"""
import asyncio
import uuid
import subprocess
from pathlib import Path
from datetime import datetime
from celery import Celery
from backend.core.config import settings

celery_app = Celery(
    "clipforge",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    # Re-queue tasks if a worker is killed mid-job (prevents silent task loss on restart)
    task_acks_late=True,
    task_reject_on_worker_lost=True,
)


def update_job_sync(job_id: str, status: str, progress: int, step: str, error: str = None):
    """Synchronous DB update for job status (runs inside Celery worker)."""
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    cur = conn.cursor()
    cur.execute(
        """UPDATE jobs SET status=?, progress=?, current_step=?, error_message=?, updated_at=?
           WHERE id=?""",
        (status, progress, step, error, datetime.utcnow().isoformat(), job_id)
    )
    conn.commit()
    conn.close()



def update_job_title_sync(job_id: str, source_title: str):
    """Update just the source_title of a job (called once we know the real video title)."""
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    cur = conn.cursor()
    cur.execute(
        "UPDATE jobs SET source_title=?, updated_at=? WHERE id=?",
        (source_title, datetime.utcnow().isoformat(), job_id)
    )
    conn.commit()
    conn.close()


def create_video_record(video_id: str, title: str, youtube_url: str, youtube_id: str, local_path: str, duration: float):
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    cur = conn.cursor()
    cur.execute(
        """INSERT OR IGNORE INTO videos (id, title, youtube_url, youtube_id, local_path, duration, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (video_id, title, youtube_url, youtube_id, local_path, duration, datetime.utcnow().isoformat())
    )
    conn.commit()
    conn.close()


def save_clip_record(clip_id: str, video_id: str, title: str, start: float, end: float,
                     duration: float, score: float, output_path: str, thumbnail_path: str,
                     transcript_segment: str):
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    cur = conn.cursor()
    cur.execute(
        """INSERT INTO clips (id, video_id, title, start_time, end_time, duration, score,
           output_path, thumbnail_path, transcript_segment, publish_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)""",
        (clip_id, video_id, title, start, end, duration, score,
         output_path, thumbnail_path, transcript_segment, datetime.utcnow().isoformat())
    )
    conn.commit()
    conn.close()


def detect_audio_level(video_path: Path) -> float:
    """Return max_volume in dB using ffmpeg volumedetect. ~-91 dB = silent."""
    import re
    import os
    null_path = "NUL" if os.name == "nt" else "/dev/null"
    try:
        result = subprocess.run(
            ["ffmpeg", "-i", str(video_path), "-af", "volumedetect",
             "-f", "null", null_path],
            capture_output=True, text=True, timeout=120
        )
        m = re.search(r"max_volume: ([\-\d\.]+) dB", result.stderr)
        if m:
            return float(m.group(1))
    except Exception as e:
        print(f"[Audio] Volume detect failed: {e}")
    return -91.0  # assume silent on error






@celery_app.task(bind=True, name="process_video")
def process_video_task(self, youtube_url: str = None, local_path: str = None,
                       job_id: str = None, auto_publish: bool = False):
    """
    Full pipeline: Download → Transcribe → Score → Cut → Reframe → Caption
    """
    from backend.services.downloader import (
        get_video_info, download_video, extract_youtube_id
    )
    from backend.services.transcriber import transcribe_video, get_segments_in_range
    from backend.services.clip_scorer import find_best_clips
    from backend.services.clip_cutter import (
        cut_clip, reframe_to_vertical, extract_thumbnail,
        burn_captions, generate_srt
    )

    video_id = str(uuid.uuid4())
    if not job_id:
        job_id = self.request.id or str(uuid.uuid4())

    try:
        # ─── Step 1: Download ───────────────────────────────────────────
        update_job_sync(job_id, "downloading", 10, "Downloading video...")

        if youtube_url:
            info = asyncio.run(get_video_info(youtube_url))
            yt_id = extract_youtube_id(youtube_url)
            title = info.get("title", "Untitled")
            duration = info.get("duration", 0)

            # Update UI title to real video name as soon as we know it
            update_job_title_sync(job_id, title)

            def dl_progress(pct: float):
                # Map yt-dlp 0–100% → job progress 10–24%
                mapped = 10 + int(pct * 0.14)
                update_job_sync(job_id, "downloading", mapped,
                                f"Downloading video... {pct:.0f}%")

            video_file = asyncio.run(download_video(youtube_url, video_id,
                                                    progress_callback=dl_progress))
        elif local_path:
            video_file = Path(local_path)
            title = video_file.stem
            yt_id = None
            duration = 0
            # Update UI title to the filename stem
            update_job_title_sync(job_id, title)
        else:
            raise ValueError("Must provide youtube_url or local_path")

        create_video_record(video_id, title, youtube_url or "", yt_id or "", str(video_file), duration)

        # ─── Step 1b: Audio check ───────────────────────────────────────
        max_vol = detect_audio_level(video_file)
        if max_vol <= -80.0:
            print(f"[Warning] Video has very low/no audio: {max_vol:.1f} dB. Proceeding with visual scene detection.")

        # ─── Step 2: Transcribe ─────────────────────────────────────────
        update_job_sync(job_id, "transcribing", 25, "Transcribing audio...")

        def transcribe_progress(pct: int, step: str):
            update_job_sync(job_id, "transcribing", pct, step)

        try:
            transcript = transcribe_video(video_file, update_fn=transcribe_progress)
            segments = transcript.get("segments", [])
        except Exception as e:
            print(f"[Transcription] Failed or skipped: {e}")
            segments = []


        # ─── Step 3: Find Best Clips (AI) ───────────────────────────────
        update_job_sync(job_id, "analyzing", 45, "AI analyzing viral moments...")
        best_clips = asyncio.run(find_best_clips(
            segments=segments,
            video_path=video_file,
            top_n=settings.CLIPS_PER_VIDEO
        ))

        if not best_clips:
            raise ValueError(
                "Could not find any speech segments or visual scenes in your video. "
                "Please upload a video with dialogue, movement, or camera cuts."
            )


        # ─── Step 4-7: Process Each Clip ────────────────────────────────
        total_clips = len(best_clips)
        for i, clip in enumerate(best_clips):
            progress = 50 + int((i / max(total_clips, 1)) * 45)
            update_job_sync(job_id, "clipping", progress, f"Processing clip {i+1}/{total_clips}...")

            clip_id = str(uuid.uuid4())
            clip_dir = settings.OUTPUT_DIR / video_id / clip_id
            clip_dir.mkdir(parents=True, exist_ok=True)

            raw_clip = clip_dir / "raw.mp4"
            vertical_clip = clip_dir / "vertical.mp4"
            final_clip = clip_dir / "final.mp4"
            srt_file = clip_dir / "captions.srt"
            thumb_file = clip_dir / "thumbnail.jpg"

            # Cut raw clip
            asyncio.run(cut_clip(video_file, raw_clip, clip.start, clip.end))

            # Reframe to 9:16
            asyncio.run(reframe_to_vertical(raw_clip, vertical_clip))

            # Generate SRT captions for this clip
            clip_segments = get_segments_in_range(segments, clip.start, clip.end)
            # Adjust timestamps relative to clip start
            adjusted_segs = [
                {**seg, "start": seg["start"] - clip.start, "end": seg["end"] - clip.start}
                for seg in clip_segments
            ]
            if adjusted_segs:
                generate_srt(adjusted_segs, srt_file)
                asyncio.run(burn_captions(vertical_clip, final_clip, srt_file))
            else:
                final_clip = vertical_clip

            # Extract thumbnail
            asyncio.run(extract_thumbnail(final_clip, thumb_file, time=1.0))

            save_clip_record(
                clip_id=clip_id,
                video_id=video_id,
                title=clip.title,
                start=clip.start,
                end=clip.end,
                duration=clip.duration,
                score=clip.score,
                output_path=str(final_clip),
                thumbnail_path=str(thumb_file),
                transcript_segment=clip.text[:500],
            )

             # Auto-publish if enabled
            if auto_publish:
                from backend.services.publisher import upload_short
                try:
                    result = upload_short(
                        video_path=final_clip,
                        title=clip.title,
                        description=clip.text[:200],
                        thumbnail_path=thumb_file,
                    )
                    import sqlite3
                    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
                    conn.execute(
                        "UPDATE clips SET publish_status='published', youtube_short_id=?, published_at=? WHERE id=?",
                        (result["id"], datetime.utcnow().isoformat(), clip_id)
                    )
                    conn.commit()
                    conn.close()
                except Exception as e:
                    print(f"[Pipeline] Auto-publish failed for clip {clip_id}: {e}")

            # Clean up intermediate files to save disk space
            try:
                if raw_clip.exists():
                    raw_clip.unlink()
                if final_clip != vertical_clip and final_clip.exists() and vertical_clip.exists():
                    vertical_clip.unlink()
            except Exception as cleanup_err:
                print(f"[Cleanup] Failed to remove intermediate clip files for {clip_id}: {cleanup_err}")

        # ─── Done & Source Cleanup ──────────────────────────────────────────
        if youtube_url and video_file.exists():
            try:
                print(f"[Cleanup] Removing source video file: {video_file}")
                video_file.unlink()
                # Remove parent directory if it's empty
                parent_dir = video_file.parent
                if parent_dir.exists() and not any(parent_dir.iterdir()):
                    parent_dir.rmdir()
            except Exception as cleanup_err:
                print(f"[Cleanup] Failed to remove source video file: {cleanup_err}")

        update_job_sync(job_id, "done", 100, f"Done! Generated {total_clips} clips.")
        return {"status": "done", "video_id": video_id, "clips": total_clips}

    except Exception as e:
        update_job_sync(job_id, "failed", 0, "Pipeline failed", error=str(e))
        raise
