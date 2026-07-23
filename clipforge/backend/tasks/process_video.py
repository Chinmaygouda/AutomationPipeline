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
    # ── Celery Beat Schedule — runs analytics check every 12 hours ──
    beat_schedule={
        "track-and-optimize-clips": {
            "task": "track_and_optimize_clips",
            "schedule": 43200,  # 12 hours in seconds
        },
    },
)


@celery_app.task(name="track_and_optimize_clips")
def track_and_optimize_clips_task():
    """Celery beat task: check analytics for all recently published clips and optimize if needed."""
    from backend.services.performance_tracker import get_clips_needing_tracking, should_check_now
    from backend.services.auto_optimizer import check_and_optimize
    clips = get_clips_needing_tracking()
    print(f"[Beat] Checking analytics for {len(clips)} clip(s)...")
    for clip in clips:
        if should_check_now(clip):
            try:
                asyncio.run(check_and_optimize(clip))
            except Exception as e:
                print(f"[Beat] Optimization failed for clip {clip['id']}: {e}")


_BEAT_PLACEHOLDER = None  # prevents duplicate conf update warning
from backend.models.db_sync import (
    update_job_sync,
    update_job_title_sync,
    link_job_video_sync,
    create_video_record,
    save_clip_record,
    save_clip_metadata,
    increment_channel_clips_generated,
)
from backend.services.notifier import notify_clips_generated, notify_pipeline_failed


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


def check_and_transcode_av1(video_path: Path) -> Path:
    """If the video is encoded in AV1, transcode it to H.264 to prevent OpenCV/FFmpeg Missing Sequence Header errors."""
    import subprocess
    import json
    try:
        cmd = ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_streams", str(video_path)]
        res = subprocess.run(cmd, capture_output=True, text=True)
        data = json.loads(res.stdout)
        codec = None
        for stream in data.get("streams", []):
            if stream.get("codec_type") == "video":
                codec = stream.get("codec_name")
                break
        
        if codec in ["av1", "av01"]:
            print(f"[Transcoder] Detected {codec} codec. Transcoding to H.264 for compatibility...")
            temp_path = video_path.with_name(video_path.stem + "_h264.mp4")
            trans_cmd = [
                "ffmpeg", "-y", "-i", str(video_path),
                "-c:v", "libx264", "-preset", "fast", "-crf", "17",
                "-c:a", "copy",
                str(temp_path)
            ]
            subprocess.run(trans_cmd, check=True)
            video_path.unlink(missing_ok=True)
            temp_path.rename(video_path)
            print("[Transcoder] Transcode complete.")
    except Exception as e:
        print(f"[Transcoder] Check/transcode failed: {e}")
    return video_path


@celery_app.task(bind=True, name="process_video")
def process_video_task(self, youtube_url: str = None, local_path: str = None,
                       job_id: str = None, auto_publish: bool = False, channel_id: str = None,
                       num_clips: int = None, clips_count: int = None, caption_style: str = None,
                       reframe_mode: str = None, burn_captions: bool = False, hook_title: bool = None,
                       clip_mode: str = "ai_highlights", **kwargs):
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
        burn_captions, generate_srt, generate_ass, _find_default_template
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

            update_job_title_sync(job_id, title)

            def dl_progress(pct: float):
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
            update_job_title_sync(job_id, title)
        else:
            raise ValueError("Must provide youtube_url or local_path")

        create_video_record(video_id, title, youtube_url or "", yt_id or "", str(video_file), duration, channel_id)
        link_job_video_sync(job_id, video_id)
        check_and_transcode_av1(video_file)
        complete_phase(video_id, "video download", _dl_start)

        # ─── Step 1b: Audio check ───────────────────────────────────────
        max_vol = detect_audio_level(video_file)
        if max_vol is None:
            print("[Warning] Could not detect video audio level or video has no audio track.")
        elif max_vol <= -80.0:
            print(f"[Warning] Video has very low/no audio: {max_vol:.1f} dB. Proceeding with visual scene detection.")

        # ─── Step 2: Transcribe & Detect Scenes in Parallel ─────────────
        update_job_sync(job_id, "transcribing", 25, "Transcribing audio & detecting scenes...")
        _tr_start = start_phase(video_id, "transcription")
        _sd_start = start_phase(video_id, "scene detection")

        def transcribe_progress(pct: int, step: str):
            mapped_pct = 25 + int((pct - 25) * 15 / 75) if pct > 25 else pct
            update_job_sync(job_id, "transcribing", mapped_pct, step)

        async def run_parallel_tasks():
            loop = asyncio.get_running_loop()
            trans_fut = loop.run_in_executor(None, transcribe_video, video_file, transcribe_progress)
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

            full_text = " ".join(s.get("text", "") for s in segments).strip()
            if full_text:
                import sqlite3 as _sq3
                _c = _sq3.connect(str(settings.DB_PATH), timeout=30)
                _c.execute("UPDATE videos SET transcript=? WHERE id=?", (full_text, video_id))
                _c.commit()
                _c.close()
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
        target_clips = num_clips if num_clips is not None else (clips_count if clips_count is not None else settings.CLIPS_PER_VIDEO)

        if clip_mode == "equal_split":
            from backend.services.equal_splitter import generate_equal_split_segments
            update_job_sync(job_id, "analyzing", 47, f"Splitting into {target_clips} equal clip(s)...")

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
        clips_saved = 0
        for i, clip in enumerate(best_clips):
            progress = 50 + int((i / max(total_clips, 1)) * 45)
            update_job_sync(job_id, "clipping", progress, f"Processing clip {i+1}/{total_clips}...")

            clip_id = str(uuid.uuid4())
            clip_dir = settings.OUTPUT_DIR / video_id / clip_id
            clip_dir.mkdir(parents=True, exist_ok=True)

            raw_clip = clip_dir / "raw.mp4"
            vertical_clip = clip_dir / "vertical.mp4"
            final_clip = clip_dir / "final.mp4"
            ass_file = clip_dir / "captions.ass"
            srt_file = clip_dir / "captions.srt"  # kept for fallback
            thumb_file = clip_dir / "thumbnail.jpg"

            try:
                # Cut raw clip
                _ffmpeg_start = start_phase(clip_id, "ffmpeg processing")
                asyncio.run(cut_clip(video_file, raw_clip, clip.start, clip.end))

                # Generate ASS/SRT caption files first
                clip_segments = get_segments_in_range(segments, clip.start, clip.end)
                adjusted_segs = [
                    {**seg, "start": seg["start"] - clip.start, "end": seg["end"] - clip.start}
                    for seg in clip_segments
                ]
                resolved_style = caption_style if caption_style is not None else settings.DEFAULT_CAPTION_STYLE
                
                sub_file = None
                use_ass = False
                if adjusted_segs and resolved_style.lower() != "none":
                    try:
                        generate_ass(adjusted_segs, ass_file, style_mode=resolved_style)
                        sub_file = ass_file
                        use_ass = True
                    except Exception as ass_err:
                        print(f"[Pipeline] ASS generation failed ({ass_err}), falling back to SRT")
                        generate_srt(adjusted_segs, srt_file)
                        sub_file = srt_file
                        use_ass = False

                # Reframe to 9:16 AND burn captions in a single pass — uses REFRAME_MODE from settings if not overridden
                resolved_reframe_mode = reframe_mode if reframe_mode is not None else settings.REFRAME_MODE
                template_path = _find_default_template()
                hook_title_text = None
                if hook_title is True or (hook_title is None and getattr(settings, 'HOOK_TITLE_DEFAULT', True)):
                    hook_title_text = clip.title if clip.title else None
                asyncio.run(reframe_to_vertical(
                    raw_clip, final_clip,
                    mode=resolved_reframe_mode,
                    template_path=template_path,
                    srt_path=sub_file,
                    use_ass=use_ass,
                    hook_title_text=hook_title_text,
                ))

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

                # Save clip record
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
                    transcript_segment=clip.text[:500] if hasattr(clip, "text") else "",
                )
                clips_saved += 1

                # Generate LLM metadata for review
                try:
                    from backend.services.metadata_generator import generate_metadata
                    import json as _json
                    clip_text = getattr(clip, "text", "") or ""
                    metadata = asyncio.run(generate_metadata(
                        transcript=clip_text,
                        clip_title=clip.title,
                        clip_duration=clip.duration,
                        segments=adjusted_segs,
                    ))
                    srt_save_path = None
                    if metadata.get("srt_content"):
                        srt_save_path = str(clip_dir / "captions.srt")
                        Path(srt_save_path).write_text(metadata["srt_content"], encoding="utf-8")
                    save_clip_metadata(
                        clip_id=clip_id,
                        title=metadata["title"],
                        description=metadata["description"],
                        tags_json=_json.dumps(metadata["tags"]),
                        pinned_comment=metadata["pinned_comment"],
                        srt_path=srt_save_path,
                    )
                except Exception as meta_err:
                    print(f"[Pipeline] Metadata generation failed for clip {clip_id}: {meta_err}")

                # Auto-publish if enabled
                if auto_publish:
                    from backend.services.publisher import upload_short
                    _up_start = start_phase(clip_id, "upload")
                    try:
                        print(f"\n[Pipeline] 🚀 UPLOADING clip {i+1}/{total_clips} to YouTube...", flush=True)
                        result = upload_short(
                            video_path=final_clip,
                            title=clip.title,
                            description=getattr(clip, "description", "") or (clip.text[:200] if hasattr(clip, "text") else ""),
                            thumbnail_path=thumb_file,
                        )
                        youtube_short_id = result["id"]
                        complete_phase(clip_id, "upload", _up_start)

                        import sqlite3
                        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
                        conn.execute(
                            "UPDATE clips SET publish_status='published', youtube_short_id=?, published_at=? WHERE id=?",
                            (youtube_short_id, datetime.utcnow().isoformat(), clip_id)
                        )
                        conn.commit()
                        conn.close()

                        # Start performance tracker
                        try:
                            from backend.new_files.performance_tracker import start_tracking
                            start_tracking(clip_id, youtube_short_id)
                        except Exception as tracker_err:
                            print(f"[Pipeline] Could not start tracker for {clip_id}: {tracker_err}")

                    except Exception as e:
                        complete_phase(clip_id, "upload", _up_start, success=False, error_message=str(e))
                        print(f"[Pipeline] Auto-publish failed for clip {clip_id}: {e}")

                # Clean up intermediate files
                try:
                    if raw_clip.exists():
                        raw_clip.unlink()
                    if vertical_clip.exists():
                        vertical_clip.unlink()
                    if ass_file.exists():
                        ass_file.unlink()
                    if srt_file.exists():
                        srt_file.unlink()
                except Exception as cleanup_err:
            except Exception as clip_err:
                print(f"[Pipeline] Clip {i+1}/{total_clips} failed, skipping: {clip_err}")
                try:
                    import shutil
                    shutil.rmtree(clip_dir, ignore_errors=True)
                except Exception:
                    pass
                continue

        # ─── Done & Source Cleanup ──────────────────────────────────────────
        # Issue 3 fix: clean up source file for BOTH youtube downloads and local uploads.
        if video_file.exists():
            try:
                print(f"[Cleanup] Removing source video file: {video_file}")
                video_file.unlink()
                # Remove parent directory if it is now empty
                parent_dir = video_file.parent
                if parent_dir.exists() and not any(parent_dir.iterdir()):
                    parent_dir.rmdir()
            except Exception as cleanup_err:
                print(f"[Cleanup] Failed to remove source video file: {cleanup_err}")

        # Issue 7 fix: increment channel.clips_generated only after successful clip generation
        if channel_id and clips_saved > 0:
            try:
                increment_channel_clips_generated(channel_id, clips_saved)
            except Exception as channel_err:
                print(f"[Pipeline] Failed to increment channel clips: {channel_err}")

        update_job_sync(job_id, "done", 100, f"Done! Generated {clips_saved}/{total_clips} clips.")

        # Phase 4: fire notification if any clips were produced
        if clips_saved > 0:
            notify_clips_generated(
                video_title=title,
                clip_count=clips_saved,
                video_id=video_id,
            )

        return {"status": "done", "video_id": video_id, "clips": clips_saved}

    except Exception as e:
        update_job_sync(job_id, "failed", 0, "Pipeline failed", error=str(e))
        notify_pipeline_failed(job_id=job_id, source_title=title if 'title' in dir() else "Unknown", error=str(e))
        raise
