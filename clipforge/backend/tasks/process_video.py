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
                       num_clips: int = None, caption_style: str = None, reframe_mode: str = None,
                       burn_captions: bool = False, hook_title: bool = None, **kwargs):
    """
    Full pipeline: Download → Transcribe → Score → Cut → Reframe → Caption → Burn (optional)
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

        create_video_record(video_id, title, youtube_url or "", yt_id or "", str(video_file), duration, channel_id)

        # Link the Job row to the Video it produced so the UI can navigate job → output
        link_job_video_sync(job_id, video_id)

        # Ensure video is not AV1 before running heavy processing
        check_and_transcode_av1(video_file)

        # ─── Step 1b: Audio check ───────────────────────────────────────
        max_vol = detect_audio_level(video_file)
        if max_vol is None:
            print("[Warning] Could not detect video audio level or video has no audio track.")
        elif max_vol <= -80.0:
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
        clips_to_generate = num_clips if num_clips is not None else settings.CLIPS_PER_VIDEO
        best_clips = asyncio.run(find_best_clips(
            segments=segments,
            video_path=video_file,
            top_n=clips_to_generate
        ))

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
                # Determine hook title text: use scorer clip title (always available at this point)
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

                # Generate unique caption for the clip
                caption_text = None
                try:
                    from backend.services.captions_manager import get_caption_for_clip
                    caption_text = asyncio.run(get_caption_for_clip(
                        title=clip.title,
                        description=clip.text[:200] if clip.text else None,
                        transcript=clip.text[:500] if clip.text else None,
                    ))
                except Exception as cap_err:
                    print(f"[Pipeline] Caption generation failed for clip {clip_id}: {cap_err}")
                    caption_text = None

                # Burn captions into video if enabled
                output_video_path = str(final_clip)
                if burn_captions and caption_text:
                    try:
                        print(f"[Pipeline] Burning caption for clip {clip_id}: style={caption_style}, text={caption_text[:80]}")
                        from backend.services.caption_burner import burn_caption_to_video
                        burned_clip = clip_dir / "final_burned.mp4"
                        output_video_path = asyncio.run(burn_caption_to_video(
                            input_path=str(final_clip),
                            output_path=str(burned_clip),
                            caption=caption_text,
                            style=resolved_style if 'resolved_style' in locals() else "modern_pop",
                            position=caption_style if caption_style in {"top", "bottom", "center"} else "bottom",
                            enable_burning=True
                        ))
                        print(f"[Pipeline] Caption burned successfully: {output_video_path}")
                    except Exception as burn_err:
                        print(f"[Pipeline] Caption burning failed for clip {clip_id}: {burn_err}. Using original video.")
                        output_video_path = str(final_clip)

                save_clip_record(
                    clip_id=clip_id,
                    video_id=video_id,
                    title=clip.title,
                    start=clip.start,
                    end=clip.end,
                    duration=clip.duration,
                    score=clip.score,
                    output_path=output_video_path,
                    thumbnail_path=str(thumb_file),
                    transcript_segment=clip.text[:500],
                    caption=caption_text,
                )
                clips_saved += 1

                # ── Generate LLM metadata for review ──────────────────────
                try:
                    from backend.services.metadata_generator import generate_metadata
                    import json as _json
                    clip_text = clip.text or ""
                    metadata = asyncio.run(generate_metadata(
                        transcript=clip_text,
                        clip_title=clip.title,
                        clip_duration=clip.duration,
                        segments=adjusted_segs,
                    ))
                    # Save SRT file if generated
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
                    print(f"[Pipeline] Metadata ready for clip {clip_id}: '{metadata['title']}'")
                except Exception as meta_err:
                    print(f"[Pipeline] Metadata generation failed for clip {clip_id}: {meta_err}")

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
                    if vertical_clip.exists():
                        vertical_clip.unlink()
                    if ass_file.exists():
                        ass_file.unlink()
                    if srt_file.exists():
                        srt_file.unlink()
                except Exception as cleanup_err:
                    print(f"[Cleanup] Failed to remove intermediate clip files for {clip_id}: {cleanup_err}")

            except Exception as clip_err:
                # Issue 9 fix: one failing clip must not corrupt the whole job.
                # Clean up its partial directory so no orphaned files remain.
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
