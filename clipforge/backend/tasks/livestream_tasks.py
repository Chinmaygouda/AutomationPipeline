"""
Live Stream Tasks — Asynchronous Celery tasks for monitoring and clipping YouTube livestreams.
"""
import os
import shutil
import tempfile
import logging
import asyncio
import subprocess
import json
import uuid
from pathlib import Path
from datetime import datetime, timezone, timedelta

from sqlalchemy import or_

from backend.tasks.celery_app import celery_app
from backend.models.database import SyncSessionLocal
from backend.models.models import LiveStreamJob, LiveStreamSegment, Video, Clip, Channel
from backend.core.config import settings
from backend.core.storage import storage_service
from backend.services.downloader import get_yt_dlp_base_args
from backend.services.transcriber import transcribe_video
from backend.services.reframe_engine import reframe_to_vertical
from backend.services.clip_cutter import get_video_dimensions

logger = logging.getLogger(__name__)


def format_seconds(seconds: float) -> str:
    """Formats seconds into HH:MM:SS or MM:SS string."""
    seconds = max(0.0, float(seconds))
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = int(seconds % 60)
    if h > 0:
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def get_media_duration(file_path: Path) -> float:
    """Uses ffprobe to obtain accurate duration of a media file."""
    try:
        cmd = [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(file_path)
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        if res.returncode == 0 and res.stdout.strip():
            return float(res.stdout.strip())
    except Exception as e:
        logger.warning(f"ffprobe duration check failed for {file_path}: {e}")
    return 0.0


def check_audio_level(audio_file: Path) -> float:
    """Returns mean audio volume in dB using ffmpeg volumedetect. True silence / muted stream is < -48 dB."""
    try:
        cmd = ["ffmpeg", "-i", str(audio_file), "-af", "volumedetect", "-f", "null", "-"]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        for line in res.stderr.splitlines():
            if "mean_volume:" in line:
                val = float(line.split("mean_volume:")[1].split("dB")[0].strip())
                return val
    except Exception as e:
        logger.debug(f"Audio volume detect failed: {e}")
    return -20.0


@celery_app.task(bind=True, name="process_livestream_segment")
def process_livestream_segment_task(self, job_id: str, is_initial: bool = False):
    """
    Downloads and processes a segment of an ongoing live stream.
    Transcribes footage, scores highlights (or even distribution), reframes to 9:16 vertical shorts,
    saves clips into the Clips Library, and updates checkpoints.
    """
    logger.info(f"[LiveStreamTask] Starting segment processing for job={job_id}, is_initial={is_initial}")

    # 1. Fetch Job from DB
    with SyncSessionLocal() as session:
        job = session.query(LiveStreamJob).filter_by(id=job_id).first()
        if not job:
            logger.error(f"[LiveStreamTask] Job {job_id} not found.")
            return

        # Check if stop was requested
        if job.stop_requested or job.status == "stopped":
            logger.info(f"[LiveStreamTask] Job {job_id} was stopped by user. Exiting task.")
            job.status = "stopped"
            job.current_step = "Monitoring stopped by user."
            session.commit()
            return

        # Record active task id
        job.active_task_id = self.request.id
        job.status = "processing"
        job.current_step = "Inspecting livestream status and available footage..."
        session.commit()

        youtube_url = job.youtube_url
        video_id = job.video_id
        video_title = job.video_title
        channel_name = job.channel_name or "Streamer"
        custom_hashtags = (job.custom_hashtags or "").strip()
        processed_until = float(job.processed_until or 0.0)
        clips_count = int(job.clips_count or 10)
        clip_mode = job.clip_generation_mode or "ai_highlights"
        interval_min = int(job.monitoring_interval_minutes or 20)
        reframe_mode = job.reframe_mode or "blur"
        gaming_layout_json = job.gaming_layout

    # 2. Check current stream status using yt-dlp
    stream_ended = False
    current_stream_duration = 0.0
    try:
        cmd_info = [
            "yt-dlp",
            "--dump-json",
            "--no-playlist",
            "--quiet",
            "--extractor-args", "youtube:player_client=android,web",
        ]
        cmd_info.extend(get_yt_dlp_base_args())
        cmd_info.append(youtube_url)

        proc = subprocess.run(cmd_info, capture_output=True, text=True, timeout=30)
        if proc.returncode == 0:
            meta = json.loads(proc.stdout)
            is_live = bool(meta.get("is_live", False))
            live_status = meta.get("live_status", "")
            if not is_live and live_status != "is_live":
                stream_ended = True
                logger.info(f"[LiveStreamTask] Stream {youtube_url} has ended (live_status={live_status}).")
            
            import time
            release_ts = meta.get("release_timestamp") or meta.get("timestamp")
            epoch = meta.get("epoch") or time.time()
            if release_ts:
                try:
                    current_stream_duration = max(0.0, float(epoch - release_ts))
                except Exception:
                    current_stream_duration = 0.0
            elif meta.get("duration"):
                current_stream_duration = float(meta["duration"])
    except Exception as e:
        logger.warning(f"[LiveStreamTask] Failed to inspect stream metadata: {e}")

    # Immediately update job total_duration in DB so UI reflects actual stream length
    total_duration = 0.0
    with SyncSessionLocal() as session:
        job = session.query(LiveStreamJob).filter_by(id=job_id).first()
        if job:
            effective_duration = current_stream_duration
            if effective_duration <= 0 and (job.processed_until or 0) > 0:
                effective_duration = float(job.processed_until) + 3600.0
            if effective_duration > 0:
                job.total_duration = max(float(job.total_duration or 0.0), effective_duration)
                session.commit()
            total_duration = float(job.total_duration or 0.0)

    # 3. Determine segment boundaries (Rolling Interval Window Architecture)
    # User's Mental Model & Continuous Monitoring Protocol:
    # 1. On initial submission (is_initial=True) for an ongoing stream:
    #    Capture the preceding interval (e.g. last 20 minutes) up to the current broadcast time [T_live - interval, T_live].
    # 2. Extract requested number of clips (e.g. 10 clips) across that exact window.
    # 3. Then, wait for the interval timer (e.g. 20m) to elapse.
    # 4. On recurring checks (is_initial=False):
    #    Capture the newly broadcast 20-minute interval [T_prev, T_prev + interval], extract clips, and continue!
    interval_sec = float(max(1, interval_min) * 60.0)
    overlap = 10.0 if (not is_initial and processed_until > 10.0) else 0.0

    effective_dur = max(total_duration, current_stream_duration)
    # Contiguous Segment Queue: Only jump forward if processed_until has physically fallen out of YouTube's 4-hour DVR buffer (>14400s)
    is_dvr_evicted = (not stream_ended) and (effective_dur > 14400.0) and ((effective_dur - processed_until) > 14400.0)

    if (is_initial and processed_until == 0.0) or is_dvr_evicted:
        if effective_dur > interval_sec:
            start_sec = max(0.0, effective_dur - interval_sec)
            end_sec = effective_dur
        else:
            start_sec = 0.0
            end_sec = max(60.0, effective_dur)
        chunk_seconds = end_sec - start_sec
    else:
        # Unbroken contiguous segment queue: next segment starts directly where previous segment ended
        start_sec = max(0.0, processed_until - overlap)
        chunk_seconds = interval_sec
        end_sec = start_sec + chunk_seconds

    # Create temporary directory for segment processing
    temp_dir = Path(tempfile.mkdtemp(prefix=f"clipforge_live_{job_id[:8]}_"))
    segment_video_path = temp_dir / "segment.mp4"
    audio_path = temp_dir / "audio.mp3"

    try:
        with SyncSessionLocal() as session:
            job = session.query(LiveStreamJob).filter_by(id=job_id).first()
            if job:
                job.current_step = f"Downloading footage segment ({format_seconds(start_sec)} - {format_seconds(end_sec)})..."
                session.commit()

        # 4. Download bounded time slice
        # Strategy A: Extract direct HLS stream URL and download slice via FFmpeg (fast & reliable)
        video_m3u8 = None
        audio_m3u8 = None
        try:
            url_cmd = [
                "yt-dlp",
                "-g",
                "--no-playlist",
            ]
            url_cmd.extend(get_yt_dlp_base_args())
            url_cmd.append(youtube_url)
            res_url = subprocess.run(url_cmd, capture_output=True, text=True, timeout=40)
            if res_url.returncode == 0 and res_url.stdout.strip():
                lines = [l.strip() for l in res_url.stdout.strip().splitlines() if l.strip() and l.startswith("http")]
                if len(lines) >= 2:
                    video_m3u8 = lines[0]
                    audio_m3u8 = lines[1]
                elif len(lines) == 1:
                    video_m3u8 = lines[0]
                    audio_m3u8 = None
        except Exception as u_err:
            logger.warning(f"[LiveStreamTask] M3U8 URL extraction failed: {u_err}")

        # Maximum download timeout set to 1 hour (3600 seconds) as specifically required
        ff_timeout = 3600

        primary_m3u8 = video_m3u8 or audio_m3u8
        if primary_m3u8 and primary_m3u8.startswith("http"):
            # Inspect available rolling buffer duration in the HLS manifest
            avail_dur = 0.0
            try:
                import urllib.request
                m_req = urllib.request.Request(primary_m3u8, headers={"User-Agent": "Mozilla/5.0"})
                manifest_text = urllib.request.urlopen(m_req, timeout=8).read().decode("utf-8")
                durs = [float(l.split(":")[1].split(",")[0]) for l in manifest_text.splitlines() if l.startswith("#EXTINF:")]
                if durs:
                    avail_dur = sum(durs)
            except Exception as m_err:
                logger.warning(f"[LiveStreamTask] Could not inspect manifest duration: {m_err}")

            if not stream_ended and avail_dur > 0:
                # Live stream rolling window: seek relative to available manifest buffer
                seek_offset = max(0.0, avail_dur - chunk_seconds)
                download_target_dur = min(avail_dur, chunk_seconds)
                logger.info(f"[LiveStreamTask] Live HLS window: {avail_dur:.1f}s available. Seeking {seek_offset:.1f}s, copying {download_target_dur:.1f}s.")
            else:
                # Completed stream or VOD: seek using absolute start timestamp
                seek_offset = start_sec
                download_target_dur = chunk_seconds

            logger.info(f"[LiveStreamTask] Downloading video+audio segment ({format_seconds(start_sec)} - {format_seconds(end_sec)}) directly from HLS manifest with ffmpeg (1-hour timeout)...")
            
            if video_m3u8 and audio_m3u8:
                ff_slice_cmd = [
                    "ffmpeg", "-y",
                    "-ss", str(seek_offset), "-i", video_m3u8,
                    "-ss", str(seek_offset), "-i", audio_m3u8,
                    "-t", str(download_target_dur),
                    "-c", "copy",
                    "-map", "0:v:0",
                    "-map", "1:a:0",
                    "-progress", "pipe:1",
                    "-nostats",
                    str(segment_video_path)
                ]
            else:
                ff_slice_cmd = [
                    "ffmpeg", "-y",
                    "-ss", str(seek_offset),
                    "-i", primary_m3u8,
                    "-t", str(download_target_dur),
                    "-c", "copy",
                    "-progress", "pipe:1",
                    "-nostats",
                    str(segment_video_path)
                ]
            
            import time
            t_start = time.time()
            last_db_update = 0.0
            last_size = 0
            last_advance_time = time.time()
            out_time_ms = 0
            total_size = 0
            speed_val = "1.0x"

            proc = subprocess.Popen(
                ff_slice_cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                bufsize=1,
                universal_newlines=True,
            )

            try:
                while True:
                    if proc.poll() is not None:
                        break

                    now = time.time()
                    if (now - t_start) > ff_timeout:
                        logger.warning(f"[LiveStreamTask] FFmpeg download reached 1-hour timeout ({ff_timeout}s). Terminating.")
                        proc.terminate()
                        try:
                            proc.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            proc.kill()
                        break

                    # Read progress lines from stdout
                    line = proc.stdout.readline()
                    if line:
                        line_str = line.strip()
                        if "=" in line_str:
                            k, v = line_str.split("=", 1)
                            k, v = k.strip(), v.strip()
                            if k == "out_time_ms":
                                try:
                                    out_time_ms = int(v)
                                except ValueError:
                                    pass
                            elif k == "total_size":
                                try:
                                    total_size = int(v)
                                except ValueError:
                                    pass
                            elif k == "speed":
                                speed_val = v
                            elif k == "progress" and v == "continue":
                                if total_size > last_size:
                                    last_size = total_size
                                    last_advance_time = now

                                if (now - last_db_update) >= 2.0:
                                    last_db_update = now
                                    downloaded_sec = max(0.0, out_time_ms / 1_000_000.0)
                                    pct = min(99, max(0, int((downloaded_sec / max(1.0, download_target_dur)) * 100)))
                                    mb_downloaded = total_size / (1024.0 * 1024.0)
                                    est_mb = (mb_downloaded * 100.0) / max(1, pct) if pct > 0 else 0.0
                                    progress_msg = f"Downloading footage segment ({format_seconds(start_sec)} - {format_seconds(end_sec)}) • {pct}% ({mb_downloaded:.1f} MB / ~{est_mb:.1f} MB) [{speed_val}]"
                                    
                                    try:
                                        with SyncSessionLocal() as session:
                                            db_job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                                            if db_job:
                                                db_job.current_step = progress_msg
                                                db_job.updated_at = datetime.now(timezone.utc)
                                                session.commit()
                                    except Exception as db_err:
                                        logger.debug(f"[LiveStreamTask] Progress DB write note: {db_err}")

                    # Stall detection: no new bytes for > 45 seconds
                    if (now - last_advance_time) > 45.0:
                        part_dur = get_media_duration(segment_video_path) if segment_video_path.exists() else 0.0
                        if part_dur >= 30.0 and (now - last_advance_time) > 90.0:
                            logger.warning(f"[LiveStreamTask] Download stalled for >90s with {part_dur:.1f}s captured. Proceeding with captured media.")
                            proc.terminate()
                            break

                proc.wait(timeout=10)
            except Exception as loop_err:
                logger.warning(f"[LiveStreamTask] FFmpeg progress monitor note: {loop_err}")
                try:
                    proc.kill()
                except Exception:
                    pass

            # Validate captured media duration
            part_dur = get_media_duration(segment_video_path) if segment_video_path.exists() else 0.0
            if part_dur >= 20.0:
                logger.info(f"[LiveStreamTask] Direct HLS download completed: captured {part_dur:.1f}s of footage.")
            elif segment_video_path.exists():
                segment_video_path.unlink(missing_ok=True)

        # Strategy B: Fallback to yt-dlp section download if direct HLS copy did not produce a valid file
        if not segment_video_path.exists() or segment_video_path.stat().st_size < 10000:
            if segment_video_path.exists():
                segment_video_path.unlink(missing_ok=True)
            dl_cmd = [
                "yt-dlp",
                "--no-playlist",
                "--live-from-start",
                "-f", "best[height<=1080]/bestvideo[height<=1080]+bestaudio/best",
                "--download-sections", f"*{int(start_sec)}-{int(end_sec)}",
                "-o", str(segment_video_path),
                "--force-overwrites",
            ]
            dl_cmd.extend(get_yt_dlp_base_args())
            dl_cmd.append(youtube_url)

            logger.info(f"[LiveStreamTask] Executing fallback download: {' '.join(dl_cmd[:8])} ...")
            dl_proc = subprocess.run(dl_cmd, capture_output=True, text=True, timeout=600)
            if dl_proc.returncode != 0:
                logger.warning(f"[LiveStreamTask] Fallback yt-dlp returned {dl_proc.returncode}: {dl_proc.stderr}")

        # Check if video file exists and has content
        if not segment_video_path.exists() or segment_video_path.stat().st_size == 0:
            logger.warning(f"[LiveStreamTask] No new footage captured for section {start_sec}-{end_sec}.")
            # If stream has ended, we can mark completed
            with SyncSessionLocal() as session:
                job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if job:
                    if stream_ended:
                        job.status = "completed"
                        job.current_step = "Livestream ended. All available footage processed."
                        job.next_check_at = None
                    else:
                        job.status = "waiting"
                        job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)
                        job.current_step = f"Waiting for new livestream footage (Next check scheduled in {interval_min} minutes)..."
                    session.commit()
            if not stream_ended:
                with SyncSessionLocal() as session:
                    job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                    if job and job.status == "waiting" and not job.stop_requested:
                        logger.info(f"[LiveStreamTask] Scheduling next segment check in {interval_min} minutes (countdown={interval_min * 60}).")
                        try:
                            scheduled_res = process_livestream_segment_task.apply_async(
                                kwargs={"job_id": job_id, "is_initial": False},
                                countdown=interval_min * 60
                            )
                            job.active_task_id = scheduled_res.id
                            session.commit()
                        except Exception as sched_err:
                            logger.warning(f"[LiveStreamTask] Failed to schedule recurring check: {sched_err}")
            return

        actual_duration = get_media_duration(segment_video_path)
        logger.info(f"[LiveStreamTask] Segment downloaded successfully: {actual_duration:.1f}s")

        if actual_duration < 10.0:
            logger.warning(f"[LiveStreamTask] Downloaded segment duration too short ({actual_duration:.1f}s), skipping processing.")
            with SyncSessionLocal() as session:
                job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if job:
                    if stream_ended:
                        job.status = "completed"
                        job.current_step = "Livestream ended. Processing complete."
                        job.next_check_at = None
                    else:
                        job.status = "waiting"
                        job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)
                        job.current_step = f"Waiting for new livestream footage (Next check in {interval_min} min)..."
                    session.commit()
            if not stream_ended:
                with SyncSessionLocal() as session:
                    job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                    if job and job.status == "waiting" and not job.stop_requested:
                        logger.info(f"[LiveStreamTask] Scheduling next segment check in {interval_min} minutes (countdown={interval_min * 60}).")
                        try:
                            scheduled_res = process_livestream_segment_task.apply_async(
                                kwargs={"job_id": job_id, "is_initial": False},
                                countdown=interval_min * 60
                            )
                            job.active_task_id = scheduled_res.id
                            session.commit()
                        except Exception as sched_err:
                            logger.warning(f"[LiveStreamTask] Failed to schedule recurring check: {sched_err}")
            return

        # 5. Extract audio for transcription
        with SyncSessionLocal() as session:
            job = session.query(LiveStreamJob).filter_by(id=job_id).first()
            if job:
                job.current_step = "Extracting audio and transcribing speech..."
                job.updated_at = datetime.now(timezone.utc)
                session.commit()

        ffmpeg_audio_cmd = [
            "ffmpeg", "-y",
            "-i", str(segment_video_path),
            "-vn",
            "-acodec", "libmp3lame",
            "-q:a", "4",
            str(audio_path)
        ]
        subprocess.run(ffmpeg_audio_cmd, capture_output=True, text=True, timeout=120)

        transcript_data = {}
        if audio_path.exists() and audio_path.stat().st_size > 0:
            try:
                transcript_data = transcribe_video(audio_path)
            except Exception as tr_err:
                logger.warning(f"[LiveStreamTask] Transcription warning: {tr_err}")
                transcript_data = {"segments": [], "text": ""}
        else:
            logger.warning(f"[LiveStreamTask] Audio extraction failed or empty.")
            transcript_data = {"segments": [], "text": ""}

        transcript_segments = transcript_data.get("segments", [])
        transcript_text = transcript_data.get("text", "").strip()

        # Dead air / silence detection (skip starting wallpapers / muted countdown screens)
        mean_vol = check_audio_level(audio_path)
        logger.info(f"[LiveStreamTask] Audio mean volume for slice {format_seconds(start_sec)} - {format_seconds(end_sec)}: {mean_vol:.1f} dB (speech segments: {len(transcript_segments)})")

        has_active_speech = bool(transcript_segments or len(transcript_text) > 10)
        is_dead_air = (mean_vol < -50.0 and not has_active_speech) or (start_sec == 0 and not has_active_speech and is_initial and mean_vol < -42.0)

        if is_dead_air:
            logger.info(f"[LiveStreamTask] Detected intro dead air / silent wallpaper at {format_seconds(start_sec)} - {format_seconds(end_sec)}. Skipping and advancing checkpoint.")
            with SyncSessionLocal() as session:
                job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if job:
                    job.processed_until = end_sec
                    job.current_step = f"Skipping intro silence / wallpaper ({format_seconds(start_sec)} - {format_seconds(end_sec)})..."
                    session.commit()
            if is_initial and not stream_ended:
                process_livestream_segment_task.delay(job_id=job_id, is_initial=True)
            return

        # 6. Candidate Highlight Selection
        with SyncSessionLocal() as session:
            job = session.query(LiveStreamJob).filter_by(id=job_id).first()
            if job:
                job.current_step = "AI is analyzing highlights and viral moments..."
                job.updated_at = datetime.now(timezone.utc)
                session.commit()

        # Count existing clips for this job video
        total_clips_existing = 0
        with SyncSessionLocal() as session:
            if video_id:
                total_clips_existing = session.query(Clip).filter_by(video_id=video_id).count()

        # Target clips to generate for this segment batch: generate requested clips count per cycle
        target_clips_for_batch = max(1, clips_count)

        selected_clip_windows = []
        target_clip_len = 40.0  # 40-second shorts

        if clip_mode == "equal_split":
            # Evenly Distributed Clips: split segment into equal buckets and pick a window inside each
            num_buckets = target_clips_for_batch
            bucket_size = actual_duration / max(1, num_buckets)
            for b in range(num_buckets):
                b_start = b * bucket_size
                b_end = min(actual_duration, b_start + bucket_size)
                matching_speech = [
                    s for s in transcript_segments
                    if s.get("start", 0) >= b_start and s.get("end", 0) <= b_end
                ]
                if matching_speech:
                    c_start = matching_speech[0].get("start", b_start)
                    c_end = min(b_end, c_start + target_clip_len)
                    text_snippet = " ".join(s.get("text", "") for s in matching_speech[:4]).strip()
                else:
                    c_start = b_start + max(0, (bucket_size - target_clip_len) / 2)
                    c_end = min(b_end, c_start + target_clip_len)
                    text_snippet = f"Livestream highlight at {format_seconds(start_sec + c_start)}"

                if c_end - c_start >= 15.0:
                    selected_clip_windows.append({
                        "start_local": c_start,
                        "end_local": c_end,
                        "duration": c_end - c_start,
                        "score": round(7.5 + (b * 0.4), 1),
                        "text": text_snippet,
                        "title": f"{video_title} - Highlight {format_seconds(start_sec + c_start)}"
                    })
        else:
            # AI Highlights: scan transcript across the entire 20-min footage and rank by engagement
            all_candidates = []
            if transcript_segments:
                curr_start = None
                curr_end = None
                curr_text = []

                for s in transcript_segments:
                    s_start = s.get("start", 0.0)
                    s_end = s.get("end", 0.0)
                    s_text = s.get("text", "")

                    if curr_start is None:
                        curr_start = s_start
                    curr_end = s_end
                    curr_text.append(s_text)

                    if (curr_end - curr_start) >= target_clip_len:
                        snippet = " ".join(curr_text).strip()
                        word_count = len(snippet.split())
                        # Virality score based on gaming action keywords and speech density
                        virality_boost = 0.8 if any(kw in snippet.lower() for kw in [
                            "gta", "car", "crazy", "fast", "look", "oh", "wow", "kill", "police", "money", "win", "bhai", "op", "khatam"
                        ]) else 0.0
                        exclamation_boost = 0.5 if ("!" in snippet or "?" in snippet) else 0.0
                        score = min(9.9, round(7.5 + (word_count / 60.0) + virality_boost + exclamation_boost, 1))

                        all_candidates.append({
                            "start_local": curr_start,
                            "end_local": curr_end,
                            "duration": curr_end - curr_start,
                            "score": score,
                            "text": snippet,
                            "title": f"{video_title} - Viral Moment {format_seconds(start_sec + curr_start)}"
                        })
                        curr_start = None
                        curr_text = []

                # After the for-loop ends, capture any remaining partial window that's >= 15s
                if curr_start is not None and curr_end is not None and (curr_end - curr_start) >= 15.0:
                    snippet = " ".join(curr_text).strip()
                    word_count = len(snippet.split())
                    virality_boost = 0.8 if any(kw in snippet.lower() for kw in [
                        "gta", "car", "crazy", "fast", "look", "oh", "wow", "kill", "police", "money", "win", "bhai", "op", "khatam"
                    ]) else 0.0
                    exclamation_boost = 0.5 if ("!" in snippet or "?" in snippet) else 0.0
                    score = min(9.9, round(7.5 + (word_count / 60.0) + virality_boost + exclamation_boost, 1))
                    all_candidates.append({
                        "start_local": curr_start,
                        "end_local": curr_end,
                        "duration": curr_end - curr_start,
                        "score": score,
                        "text": snippet,
                        "title": f"{video_title} - Viral Moment {format_seconds(start_sec + curr_start)}"
                    })

            if all_candidates:
                # Pick the highest-scored viral moment in this 20-minute chunk
                all_candidates.sort(key=lambda c: c["score"], reverse=True)
                selected_clip_windows = all_candidates[:target_clips_for_batch]

        # Supplement candidate selection if speech or split analysis produced fewer candidates than requested
        if len(selected_clip_windows) < target_clips_for_batch and actual_duration >= 15.0:
            needed = target_clips_for_batch - len(selected_clip_windows)
            # Maximum clips we can non-overlappingly fit in this footage (minimum 15s each)
            min_clip_dur = 15.0
            preferred_clip_dur = min(target_clip_len, max(min_clip_dur, actual_duration / max(1, target_clips_for_batch)))
            max_possible_new = int(actual_duration / max(min_clip_dur, preferred_clip_dur * 0.5))
            needed = min(needed, max_possible_new)

            if needed > 0:
                # Gather already-claimed time windows to avoid overlap
                claimed_windows = [(w["start_local"], w["end_local"]) for w in selected_clip_windows]

                # Divide remaining footage into `needed` evenly-spaced non-overlapping slots
                slot_size = actual_duration / max(1, target_clips_for_batch)
                for i in range(target_clips_for_batch):
                    if len(selected_clip_windows) >= target_clips_for_batch:
                        break
                    slot_start = i * slot_size
                    slot_end = min(actual_duration, slot_start + slot_size)
                    # Skip if this slot already has a claimed window
                    overlap = any(
                        not (c_end <= slot_start or c_start >= slot_end)
                        for c_start, c_end in claimed_windows
                    )
                    if overlap:
                        continue
                    # Place clip centered in this slot
                    clip_dur = min(preferred_clip_dur, slot_end - slot_start)
                    if clip_dur < min_clip_dur:
                        continue
                    c_start = max(slot_start, min(slot_end - clip_dur, slot_start + (slot_end - slot_start - clip_dur) / 2))
                    c_end = min(actual_duration, c_start + clip_dur)
                    if c_end - c_start < min_clip_dur:
                        continue
                    selected_clip_windows.append({
                        "start_local": c_start,
                        "end_local": c_end,
                        "duration": c_end - c_start,
                        "score": round(7.5 + (i * 0.1), 1),
                        "text": f"High energy gameplay moment from livestream at {format_seconds(start_sec + c_start)}",
                        "title": f"{video_title} - Moment {format_seconds(start_sec + c_start)}"
                    })
                    claimed_windows.append((c_start, c_end))

        # 7. Render each clip into 9:16 Vertical Shorts (1080x1920)
        clips_created_count = 0
        total_clips_existing = 0
        with SyncSessionLocal() as session:
            if video_id:
                total_clips_existing = session.query(Clip).filter_by(video_id=video_id).count()

        for idx, c_win in enumerate(selected_clip_windows):
            if clips_created_count >= target_clips_for_batch:
                logger.info(f"[LiveStreamTask] Batch target clip count reached ({target_clips_for_batch}). Stopping batch rendering.")
                break

            # Check stop condition between clips
            with SyncSessionLocal() as session:
                chk_job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if chk_job and (chk_job.stop_requested or chk_job.status == "stopped"):
                    logger.info(f"[LiveStreamTask] Stop requested during clip rendering. Halting.")
                    break
                if chk_job:
                    # Dynamically refresh layout and reframe mode in case user updated framing mid-cycle
                    if chk_job.reframe_mode:
                        reframe_mode = chk_job.reframe_mode
                    gaming_layout_json = chk_job.gaming_layout
                    chk_job.status = "processing"
                    chk_job.current_step = f"Rendering 9:16 vertical short {idx + 1} of {len(selected_clip_windows)}..."
                    chk_job.updated_at = datetime.now(timezone.utc)
                    session.commit()

            clip_id = str(uuid.uuid4())
            c_start_local = c_win["start_local"]
            c_end_local = c_win["end_local"]
            c_dur = c_win["duration"]

            # Global timestamps relative to start of entire stream
            global_start = start_sec + c_start_local
            global_end = start_sec + c_end_local

            # Cut raw subclip from segment
            raw_subclip = temp_dir / f"raw_clip_{idx}.mp4"
            cut_cmd = [
                "ffmpeg", "-y",
                "-ss", str(c_start_local),
                "-i", str(segment_video_path),
                "-t", str(c_dur),
                "-c:v", "libx264", "-c:a", "aac",
                "-preset", "fast",
                str(raw_subclip)
            ]
            subprocess.run(cut_cmd, capture_output=True, text=True, timeout=120)

            if not raw_subclip.exists() or raw_subclip.stat().st_size == 0:
                logger.warning(f"[LiveStreamTask] Failed to cut raw subclip {idx}")
                continue

            # Reframe to 9:16 vertical format (1080x1920)
            vertical_output = temp_dir / f"vertical_{idx}.mp4"
            try:
                if reframe_mode == "gaming" and gaming_layout_json:
                    from backend.services.layout_engine import LayoutEngine
                    gl_cfg = json.loads(gaming_layout_json) if isinstance(gaming_layout_json, str) else gaming_layout_json
                    raw_w, raw_h = asyncio.run(get_video_dimensions(raw_subclip))
                    plan = LayoutEngine.create_gaming_plan(gl_cfg, raw_w, raw_h, 1080, 1920)
                    asyncio.run(reframe_to_vertical(raw_subclip, vertical_output, plan=plan))
                    logger.info(f"[LiveStreamTask] Successfully rendered Dual-Region Gaming clip {idx} with facecam overlay")
                else:
                    asyncio.run(reframe_to_vertical(raw_subclip, vertical_output))
            except Exception as rf_err:
                logger.warning(f"[LiveStreamTask] Reframe failed: {rf_err}, using fallback vertical scale")
                # Fallback FFmpeg 9:16 filter with backdrop blur
                fb_cmd = [
                    "ffmpeg", "-y", "-i", str(raw_subclip),
                    "-filter_complex",
                    "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:20[bg];"
                    "[0:v]scale=1080:1920:force_original_aspect_ratio=decrease[fg];"
                    "[bg][fg]overlay=(W-w)/2:(H-h)/2",
                    "-c:v", "libx264", "-c:a", "aac", "-preset", "fast",
                    str(vertical_output)
                ]
                subprocess.run(fb_cmd, capture_output=True, text=True, timeout=180)

            if not vertical_output.exists() or vertical_output.stat().st_size == 0:
                logger.warning(f"[LiveStreamTask] Vertical rendering failed for clip {idx}")
                continue

            # Generate thumbnail
            thumb_output = temp_dir / f"thumb_{idx}.jpg"
            thumb_cmd = [
                "ffmpeg", "-y",
                "-ss", str(min(2.0, c_dur / 2.0)),
                "-i", str(vertical_output),
                "-vframes", "1",
                "-q:v", "2",
                str(thumb_output)
            ]
            subprocess.run(thumb_cmd, capture_output=True, text=True, timeout=30)

            # Store artifacts in outputs directory
            clip_dir = Path(settings.OUTPUT_DIR) / str(video_id) / str(clip_id)
            clip_dir.mkdir(parents=True, exist_ok=True)
            dest_clip_path = clip_dir / "final.mp4"
            clean_base_path = clip_dir / "clean_base.mp4"
            dest_thumb_path = clip_dir / "thumbnail.jpg"

            # Preserve un-burned vertical render as clean_base for non-destructive re-renders
            shutil.copy2(str(vertical_output), str(clean_base_path))
            shutil.copy2(str(vertical_output), str(dest_clip_path))
            if thumb_output.exists():
                shutil.copy2(str(thumb_output), str(dest_thumb_path))
                thumb_str = str(dest_thumb_path)
            else:
                thumb_str = ""

            clip_title = f"{video_title} - Part {total_clips_existing + clips_created_count + 1} ({format_seconds(global_start)})"

            # 1. Resolve default caption style from job configuration or destination channel(s)
            channel_caption_style = "hormozi"
            try:
                with SyncSessionLocal() as session:
                    cur_job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                    if cur_job and getattr(cur_job, "caption_style", None):
                        channel_caption_style = cur_job.caption_style
                    elif cur_job and getattr(cur_job, "destination_channel_ids", None):
                        try:
                            parsed_ids = json.loads(cur_job.destination_channel_ids)
                            if isinstance(parsed_ids, list) and parsed_ids:
                                first_ch = session.query(Channel).filter(
                                    or_(Channel.id == str(parsed_ids[0]), Channel.youtube_channel_id == str(parsed_ids[0]))
                                ).first()
                                if first_ch and getattr(first_ch, "default_caption_style", None):
                                    channel_caption_style = first_ch.default_caption_style
                        except Exception:
                            pass
                    if channel_caption_style == "hormozi":
                        dest_ch = session.query(Channel).filter_by(is_destination=True, is_active=True).first()
                        if dest_ch and getattr(dest_ch, "default_caption_style", None):
                            channel_caption_style = dest_ch.default_caption_style
            except Exception as cap_err:
                logger.warning(f"[LiveStreamTask] Caption style resolution note: {cap_err}")

            # Generate High-CTR Curiosity-Gap Hook & SEO Metadata
            from backend.services.seo_engine import generate_shorts_seo_sync
            try:
                seo_meta = generate_shorts_seo_sync(
                    transcript_text=c_win.get("text", ""),
                    source_title=video_title,
                    channel_name=channel_name,
                    category="gaming",
                    custom_hashtags=custom_hashtags,
                )
                generated_hook = seo_meta.get("hook_headline") or f"{video_title[:35]} 😱"
                final_title = seo_meta.get("title") or f"{video_title[:45]} #Shorts"
                final_desc = seo_meta.get("description") or f"{c_win['text']}\n\nCaptured live from {youtube_url}"
                final_tags = json.dumps(seo_meta.get("tags") or ["Shorts", "gaming", "viral"])
            except Exception as seo_err:
                logger.warning(f"[LiveStreamTask] Pre-clip SEO generation note: {seo_err}")
                generated_hook = f"{video_title[:30]} 😱"
                final_title = f"{video_title[:45]} #Shorts"[:70]
                final_desc = f"{c_win['text']}\n\nCaptured live from {youtube_url}"
                final_tags = json.dumps(["Shorts", "gaming", "viral"])

            # Map transcript segments overlapping this clip window to local relative timestamps [0, c_dur]
            clip_blocks = []
            for s in transcript_segments:
                s_st = s.get("start", 0.0)
                s_en = s.get("end", 0.0)
                if s_en > c_start_local and s_st < c_end_local:
                    local_st = max(0.0, s_st - c_start_local)
                    local_en = min(c_dur, s_en - c_start_local)
                    if local_en > local_st and s.get("text", "").strip():
                        block_dict = {
                            "start": local_st,
                            "end": local_en,
                            "text": s.get("text", "").strip(),
                        }
                        if "words" in s and isinstance(s["words"], list):
                            local_words = []
                            for w in s["words"]:
                                w_st = w.get("start", s_st)
                                w_en = w.get("end", s_en)
                                if w_en > c_start_local and w_st < c_end_local:
                                    local_words.append({
                                        "word": w.get("word", ""),
                                        "start": max(0.0, w_st - c_start_local),
                                        "end": min(c_dur, w_en - c_start_local),
                                    })
                            if local_words:
                                block_dict["words"] = local_words
                        clip_blocks.append(block_dict)

            # 2. Render persistent viral hook overlay (White Banner / Top Clean) AND kinetic speech captions onto final.mp4
            try:
                from backend.api.routes.captions import render_clip_hook_and_captions_sync
                burn_res = render_clip_hook_and_captions_sync(
                    clip_id=clip_id,
                    output_path=str(dest_clip_path),
                    duration=c_dur,
                    hook_headline=generated_hook,
                    hook_style="white_banner",
                    caption_style=channel_caption_style,
                    blocks=clip_blocks,  # Automatically burns spoken captions + top viral hook!
                    clean_base_path=str(clean_base_path),
                )
                if burn_res.get("thumbnail_path"):
                    thumb_str = burn_res["thumbnail_path"]
            except Exception as hook_burn_err:
                logger.warning(f"[LiveStreamTask] Hook overlay rendering note: {hook_burn_err}")

            try:
                storage_clip_key = f"outputs/{video_id}/{clip_id}/final.mp4"
                storage_service.put(storage_clip_key, str(dest_clip_path))
            except Exception as st_err:
                logger.warning(f"[LiveStreamTask] Storage sync note: {st_err}")

            # Create Clip in DB
            with SyncSessionLocal() as session:
                new_clip = Clip(
                    id=clip_id,
                    video_id=video_id,
                    title=final_title,
                    description=final_desc,
                    tags=final_tags,
                    start_time=global_start,
                    end_time=global_end,
                    duration=c_dur,
                    score=float(c_win["score"]),
                    output_path=str(dest_clip_path),
                    thumbnail_path=thumb_str,
                    transcript_segment=c_win["text"],
                    caption_style=channel_caption_style,
                    hook_headline=generated_hook,
                    hook_style="white_banner",
                    publish_status="draft",
                    status="completed"
                )
                session.add(new_clip)
                session.commit()


            # Auto-publish to YouTube GTA channels with Algorithmic SEO & 10s Grace Period
            try:
                with SyncSessionLocal() as session:
                    cur_job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                    should_publish = bool(cur_job and getattr(cur_job, "auto_publish", True))
                    tags_to_use = (getattr(cur_job, "custom_hashtags", None) or "#GTA6 #CarryMinati #GTA #gaming #viral #shorts").strip()
                    target_privacy = getattr(cur_job, "publish_privacy", "public") or "public"
                    selected_dest_ids = []
                    if cur_job and getattr(cur_job, "destination_channel_ids", None):
                        try:
                            parsed_ids = json.loads(cur_job.destination_channel_ids)
                            if isinstance(parsed_ids, list):
                                selected_dest_ids = [str(x) for x in parsed_ids if x]
                        except Exception:
                            selected_dest_ids = []

                if should_publish:
                    from backend.models.models import PublishTarget, PublishStatus
                    from backend.tasks.clip_tasks import publish_clip_task
                    from backend.services.seo_engine import generate_shorts_seo_sync

                    with SyncSessionLocal() as session:
                        db_clip = session.query(Clip).filter_by(id=clip_id).first()
                        if selected_dest_ids:
                            connected_channels = session.query(Channel).filter(
                                or_(Channel.id.in_(selected_dest_ids), Channel.youtube_channel_id.in_(selected_dest_ids)),
                                Channel.is_active == True,
                            ).all()
                        else:
                            connected_channels = session.query(Channel).filter_by(is_destination=True, is_active=True).all()
                            if not connected_channels:
                                connected_channels = session.query(Channel).filter_by(is_active=True).all()

                        if db_clip and connected_channels:
                            first_ch_name = getattr(connected_channels[0], "channel_name", "") or ""
                            # Generate High-CTR Curiosity-Gap Hook & SEO Metadata
                            try:
                                seo_meta = generate_shorts_seo_sync(
                                    transcript_text=c_win.get("text", ""),
                                    source_title=video_title,
                                    channel_name=first_ch_name,
                                    category="gaming",
                                    custom_hashtags=tags_to_use,
                                )
                                db_clip.title = seo_meta.get("title") or f"{video_title[:45]} #Shorts"
                                db_clip.description = seo_meta.get("description") or f"{c_win['text']}\n\nCaptured live from {youtube_url}"
                                db_clip.tags = json.dumps(seo_meta.get("tags") or ["Shorts", "gaming", "viral"])
                            except Exception as seo_err:
                                logger.warning(f"[LiveStreamTask] SEO generation note: {seo_err}")
                                tag_words = [t for t in tags_to_use.split() if t.startswith("#") or t]
                                formatted_tags = " ".join(t if t.startswith("#") else f"#{t}" for t in tag_words)
                                db_clip.title = f"{video_title[:45]} #Shorts"[:70]
                                db_clip.description = f"{c_win['text']}\n\n{formatted_tags}\n\nCaptured live from {youtube_url}"
                                db_clip.tags = json.dumps(["Shorts", "gaming", "viral"])

                            # 10-Second Auto-Publish Grace Period
                            now_utc = datetime.now(timezone.utc)
                            grace_expires = now_utc + timedelta(seconds=10)

                            db_clip.privacy = target_privacy
                            db_clip.publish_status = PublishStatus.QUEUED.value
                            db_clip.publish_stage = "grace_period"
                            db_clip.publish_progress = 0
                            db_clip.grace_period_expires_at = grace_expires
                            db_clip.publish_started_at = now_utc
                            session.commit()

                            for ch in connected_channels:
                                pt_id = str(uuid.uuid4())
                                idemp = f"pub_live_{clip_id[:8]}_{ch.id[:8]}_{uuid.uuid4().hex[:6]}"
                                pt = PublishTarget(
                                    id=pt_id,
                                    clip_id=clip_id,
                                    destination_id=ch.id,
                                    status="queued",
                                    publish_stage="grace_period",
                                    publish_progress=0.0,
                                    grace_period_expires_at=grace_expires,
                                    idempotency_key=idemp,
                                    privacy=target_privacy,
                                    publish_started_at=now_utc
                                )
                                session.add(pt)
                                session.commit()

                                logger.info(f"[LiveStreamTask] Enqueued 10s auto-publish grace period for clip {clip_id} to YouTube channel '{ch.channel_name}' ({ch.id})...")
                                async_res = publish_clip_task.apply_async(
                                    args=[clip_id],
                                    kwargs={
                                        "channel_id": ch.id,
                                        "target_id": pt_id,
                                        "privacy": target_privacy,
                                        "force": True
                                    },
                                    countdown=10
                                )
                                pt.publish_task_id = async_res.id
                                session.commit()
            except Exception as auto_pub_err:
                logger.warning(f"[LiveStreamTask] Auto-publish dispatch note: {auto_pub_err}")

            clips_created_count += 1
            logger.info(f"[LiveStreamTask] Successfully created and saved clip {clip_id}: '{clip_title}'")

        # 8. Record completed segment and update checkpoint
        segment_end_timestamp = start_sec + actual_duration
        with SyncSessionLocal() as session:
            job = session.query(LiveStreamJob).filter_by(id=job_id).first()
            if job:
                # Add Segment entry
                new_seg = LiveStreamSegment(
                    id=str(uuid.uuid4()),
                    job_id=job.id,
                    segment_index=len(job.segments),
                    start_time=start_sec,
                    end_time=segment_end_timestamp,
                    duration=actual_duration,
                    clips_generated=clips_created_count,
                    status="completed"
                )
                session.add(new_seg)

                # Update job checkpoints
                job.processed_until = segment_end_timestamp
                job.total_duration = max(float(job.total_duration or 0.0), segment_end_timestamp, current_stream_duration)
                job.newly_detected_duration = 0.0
                job.last_processed_at = datetime.now(timezone.utc)
                job.error_message = None

                # Check if stream has ended or user stop was requested
                next_check_countdown_sec = interval_min * 60
                if job.stop_requested or job.status == "stopped":
                    job.status = "stopped"
                    job.current_step = "Monitoring stopped by user."
                    job.next_check_at = None
                elif stream_ended:
                    job.status = "completed"
                    job.current_step = "Livestream ended. All available footage processed and clips saved to library."
                    job.next_check_at = None
                else:
                    # Contiguous Segment Backlog Queue:
                    # Check if the stream has already broadcasted enough footage while this cycle was rendering
                    available_lag = max(0.0, current_stream_duration - segment_end_timestamp)
                    if available_lag >= interval_sec:
                        # Full interval ready immediately in backlog! Zero waiting time.
                        next_check_countdown_sec = 0
                        job.status = "waiting"
                        job.next_check_at = datetime.now(timezone.utc)
                        job.current_step = f"Stream backlog ready ({format_seconds(available_lag)} new footage). Starting next cycle immediately (0s wait)..."
                    else:
                        remaining_sec = max(0.0, interval_sec - available_lag)
                        next_check_countdown_sec = int(remaining_sec)
                        job.status = "waiting"
                        job.next_check_at = datetime.now(timezone.utc) + timedelta(seconds=next_check_countdown_sec)
                        wait_mins = max(1, int(next_check_countdown_sec // 60))
                        job.current_step = f"Waiting for next check cycle in {wait_mins}m (will generate {target_clips_for_batch} clips from new footage)..."

                session.commit()

        # 9. Schedule next check if still active
        if not stream_ended:
            with SyncSessionLocal() as session:
                job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if job and job.status == "waiting" and not job.stop_requested:
                    logger.info(f"[LiveStreamTask] Scheduling next segment check (countdown={next_check_countdown_sec}s).")
                    try:
                        scheduled_res = process_livestream_segment_task.apply_async(
                            kwargs={"job_id": job_id, "is_initial": False},
                            countdown=max(0, next_check_countdown_sec)
                        )
                        job.active_task_id = scheduled_res.id
                        session.commit()
                    except Exception as sched_err:
                        logger.warning(f"[LiveStreamTask] Failed to schedule recurring check: {sched_err}")

    except Exception as e:
        logger.exception(f"[LiveStreamTask] Error processing segment for job {job_id}: {e}")
        with SyncSessionLocal() as session:
            job = session.query(LiveStreamJob).filter_by(id=job_id).first()
            if job:
                job.error_message = str(e)
                if not job.stop_requested:
                    job.status = "waiting"
                    job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)
                    job.current_step = f"Waiting for next check cycle after error (Next check in {interval_min} min)..."
                session.commit()
        if not stream_ended:
            with SyncSessionLocal() as session:
                job = session.query(LiveStreamJob).filter_by(id=job_id).first()
                if job and job.status == "waiting" and not job.stop_requested:
                    logger.info(f"[LiveStreamTask] Scheduling next segment check after error in {interval_min} minutes (countdown={interval_min * 60}).")
                    try:
                        scheduled_res = process_livestream_segment_task.apply_async(
                            kwargs={"job_id": job_id, "is_initial": False},
                            countdown=interval_min * 60
                        )
                        job.active_task_id = scheduled_res.id
                        session.commit()
                    except Exception as sched_err:
                        logger.warning(f"[LiveStreamTask] Failed to reschedule after error: {sched_err}")
    finally:
        # Clean up temporary directory
        try:
            shutil.rmtree(temp_dir, ignore_errors=True)
        except Exception:
            pass
