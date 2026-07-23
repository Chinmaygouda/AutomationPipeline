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
from backend.services.pipeline_analytics import start_phase, complete_phase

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
                       job_id: str = None, auto_publish: bool = False,
                       clips_count: int = None, clip_mode: str = "ai_highlights"):
    """
    Full pipeline: Download → Transcribe → Score/Split → Cut → Reframe → Caption
    clip_mode: 'ai_highlights' (default AI scoring) or 'equal_split'
    """
    from backend.services.downloader import (
        get_video_info, download_video, extract_youtube_id
    )
    from backend.services.transcriber import transcribe_video, get_segments_in_range
    from backend.services.clip_scorer import find_best_clips
    from backend.services.clip_cutter import (
        cut_clip, reframe_to_vertical, extract_thumbnail,
        burn_captions, generate_srt, extract_final_clip
    )

    video_id = str(uuid.uuid4())
    if not job_id:
        job_id = self.request.id or str(uuid.uuid4())

    try:
        # ─── Step 1: Download ───────────────────────────────────────────
        update_job_sync(job_id, "downloading", 10, "Downloading video...")
        _dl_start = start_phase(video_id, "video download")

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
        complete_phase(video_id, "video download", _dl_start)

        # ─── Step 1b: Audio check ───────────────────────────────────────
        max_vol = detect_audio_level(video_file)
        if max_vol <= -80.0:
            print(f"[Warning] Video has very low/no audio: {max_vol:.1f} dB. Proceeding with visual scene detection.")

        # ─── Step 2: Transcribe & Detect Scenes in Parallel ─────────────
        update_job_sync(job_id, "transcribing", 25, "Transcribing audio & detecting scenes...")
        _tr_start = start_phase(video_id, "transcription")
        _sd_start = start_phase(video_id, "scene detection")

        def transcribe_progress(pct: int, step: str):
            # Scale transcription progress between 25% and 40% to keep progress bar correct
            mapped_pct = 25 + int((pct - 25) * 15 / 75) if pct > 25 else pct
            update_job_sync(job_id, "transcribing", mapped_pct, step)

        async def run_parallel_tasks():
            loop = asyncio.get_running_loop()
            
            # Start transcription task in executor thread
            trans_fut = loop.run_in_executor(None, transcribe_video, video_file, transcribe_progress)
            
            # Start scene detection task in executor thread (if AI Highlights mode is used)
            if clip_mode != "equal_split":
                from backend.services.scene_detector import detect_scenes
                scenes_fut = loop.run_in_executor(None, detect_scenes, video_file)
            else:
                async def empty_list():
                    return []
                scenes_fut = empty_list()
                
            return await asyncio.gather(trans_fut, scenes_fut)

        try:
            transcript, scenes = asyncio.run(run_parallel_tasks())
            segments = transcript.get("segments", [])

            # Persist full transcript to videos table for optimizer use
            full_text = " ".join(s.get("text", "") for s in segments).strip()
            if full_text:
                import sqlite3 as _sq3
                _c = _sq3.connect(str(settings.DB_PATH), timeout=30)
                _c.execute("UPDATE videos SET transcript=? WHERE id=?", (full_text, video_id))
                _c.commit()
                _c.close()
                print(f"[Transcription] Full transcript saved to DB ({len(full_text)} chars)", flush=True)
            complete_phase(video_id, "transcription", _tr_start)
            complete_phase(video_id, "scene detection", _sd_start)
        except Exception as e:
            print(f"[Transcription/SceneDetection] Parallel processing error: {e}")
            complete_phase(video_id, "transcription", _tr_start, success=False, error_message=str(e))
            complete_phase(video_id, "scene detection", _sd_start, success=False, error_message=str(e))
            segments = []
            scenes = []


        # ─── Step 3: Find Best Clips (AI) or Equal Split ───────────────
        update_job_sync(job_id, "analyzing", 45, "AI analyzing viral moments...")
        _sc_start = start_phase(video_id, "clip scoring")
        target_clips = clips_count if clips_count is not None else settings.CLIPS_PER_VIDEO

        if clip_mode == "equal_split":
            # ── Equal Split mode: divide video into equal segments ─────
            from backend.services.equal_splitter import generate_equal_split_segments
            update_job_sync(job_id, "analyzing", 47, f"Splitting into {target_clips} equal clip(s)...")

            # Create lightweight clip-like objects compatible with the rest of the pipeline
            class _ClipProxy:
                def __init__(self, seg: dict):
                    self.start     = seg["start"]
                    self.end       = seg["end"]
                    self.duration  = seg["duration"]
                    self.title     = seg["title"]
                    self.text      = seg["text"]
                    self.score     = seg["score"]
                    self.description   = seg["description"]
                    self.hashtags      = seg["hashtags"]
                    self.pinned_comment = seg["pinned_comment"]

            raw_segs = generate_equal_split_segments(video_file, target_clips)
            best_clips = [_ClipProxy(s) for s in raw_segs]
        else:
            # ── AI Highlights mode (existing behavior) ─────────────────
            best_clips = asyncio.run(find_best_clips(
                segments=segments,
                video_path=video_file,
                top_n=target_clips,
                scenes=scenes
            ))

        complete_phase(video_id, "clip scoring", _sc_start)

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

            # Generate SRT captions for this clip
            clip_segments = get_segments_in_range(segments, clip.start, clip.end)
            # Adjust timestamps relative to clip start
            adjusted_segs = [
                {**seg, "start": seg["start"] - clip.start, "end": seg["end"] - clip.start}
                for seg in clip_segments
            ]
            
            _ffmpeg_start = start_phase(clip_id, "ffmpeg processing")
            if adjusted_segs:
                generate_srt(adjusted_segs, srt_file)
                asyncio.run(extract_final_clip(video_file, final_clip, clip.start, clip.end, srt_file))
            else:
                asyncio.run(extract_final_clip(video_file, final_clip, clip.start, clip.end))

            # Extract thumbnail
            asyncio.run(extract_thumbnail(final_clip, thumb_file, time=1.0))
            complete_phase(clip_id, "ffmpeg processing", _ffmpeg_start)

            # Run content understanding ONCE for this clip
            try:
                from backend.services.content_understanding import analyze_content
                clip_transcript_segment = clip.text[:800] if hasattr(clip, "text") else ""
                asyncio.run(analyze_content(
                    clip_id=clip_id,
                    transcript=clip_transcript_segment,
                    clip_title=clip.title,
                    scene_intensity=clip.score if hasattr(clip, "score") else 0.0,
                ))
            except Exception as _cu_err:
                print(f"[Pipeline] Content understanding error for {clip_id}: {_cu_err}")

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
            
            # Save AI generated metadata
            import sqlite3
            conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
            conn.execute(
                """INSERT OR REPLACE INTO metadata (video_id, title, description, tags, hashtags, pinned_comment, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (clip_id, clip.title, clip.description, "", clip.hashtags, clip.pinned_comment, datetime.utcnow().isoformat())
            )
            conn.commit()
            conn.close()

             # Auto-publish if enabled
            if auto_publish:
                from backend.services.publisher import upload_short
                _up_start = start_phase(clip_id, "upload")
                try:
                    print(f"\n{'='*60}", flush=True)
                    print(f"  [Pipeline] 🚀  UPLOADING clip {i+1}/{total_clips} to YouTube…", flush=True)
                    print(f"  clip_id : {clip_id}", flush=True)
                    print(f"  title   : {clip.title}", flush=True)
                    print(f"{'='*60}\n", flush=True)

                    result = upload_short(
                        video_path=final_clip,
                        title=clip.title,
                        description=clip.text[:200],
                        thumbnail_path=thumb_file,
                    )

                    youtube_short_id = result["id"]
                    print(f"[Pipeline] ✅  Upload successful!", flush=True)
                    print(f"[Pipeline]    YouTube ID  : {youtube_short_id}", flush=True)
                    print(f"[Pipeline]    URL         : {result['url']}", flush=True)
                    complete_phase(clip_id, "upload", _up_start)

                    import sqlite3
                    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
                    conn.execute(
                        "UPDATE clips SET publish_status='published', youtube_short_id=?, published_at=? WHERE id=?",
                        (youtube_short_id, datetime.utcnow().isoformat(), clip_id)
                    )
                    conn.commit()
                    conn.close()

                    # ── Start performance tracker (queues into video_tracking_queue) ──
                    try:
                        from backend.new_files.performance_tracker import start_tracking
                        task_id = start_tracking(clip_id, youtube_short_id)
                        print(
                            f"[Pipeline] ⏱  Performance tracker scheduled "
                            f"(starts in 5 min).  task_id={task_id}",
                            flush=True,
                        )
                    except Exception as tracker_err:
                        print(
                            f"[Pipeline] ⚠  Could not start tracker for {clip_id}: {tracker_err}",
                            flush=True,
                        )

                except Exception as e:
                    complete_phase(clip_id, "upload", _up_start, success=False, error_message=str(e))
                    print(f"[Pipeline] ❌  Auto-publish failed for clip {clip_id}: {e}", flush=True)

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
