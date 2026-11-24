"""
Live Stream API Routes — Endpoints for validating YouTube livestreams, starting monitoring,
tracking real-time progress, stopping, and resuming live clipping.
"""
import uuid
import logging
import json
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Dict, Any, Union
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from sqlalchemy.orm import selectinload

from backend.models.database import get_db
from backend.models.models import LiveStreamJob, LiveStreamSegment, Video, Clip
from backend.services.livestream_service import validate_livestream, get_livestream_metadata
from backend.services.gaming_geometry import validate_gaming_layout
from backend.tasks.livestream_tasks import process_livestream_segment_task
from backend.tasks.celery_app import celery_app

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/livestream", tags=["Live Streaming"])


class ValidateRequest(BaseModel):
    url: str


class StartMonitoringRequest(BaseModel):
    youtube_url: str
    clip_count: int = 10
    clip_generation_mode: str = "ai_highlights"  # "ai_highlights" | "equal_split"
    reframe_mode: str = "blur"  # "blur" | "gaming"
    gaming_layout: Optional[Dict[str, Any]] = None
    gameplay_roi: Optional[Dict[str, Any]] = None
    facecam_roi: Optional[Dict[str, Any]] = None
    facecam_placement: Optional[str] = None
    resolution: Optional[str] = "1080p"
    clip_duration: Optional[int] = 60
    channel_id: Optional[str] = None
    poll_interval_seconds: Optional[int] = None
    max_duration_hours: Optional[float] = None
    start_offset_seconds: float = 0.0
    monitoring_interval_minutes: int = 20
    auto_publish: bool = True
    destination_channel_ids: Optional[List[str]] = None
    destination_instagram_account_ids: Optional[List[str]] = None
    auto_publish_instagram: Optional[bool] = None
    custom_hashtags: Optional[str] = None
    publish_privacy: str = "public"
    caption_style: Optional[str] = "hormozi"
    start_immediately: bool = True


class AutoDetectFacecamRequest(BaseModel):
    youtube_url: Optional[str] = None
    timestamp: float = 0.0
    frame_data: Optional[str] = None
    template_roi: Optional[Dict[str, float]] = None


@router.post("/validate")
async def validate_url_endpoint(req: ValidateRequest, db: AsyncSession = Depends(get_db)):
    """
    Validates a YouTube livestream URL.
    Checks live status, detects upcoming/ended/live, and checks if already actively monitored.
    """
    url = req.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="YouTube URL cannot be empty")

    res = await validate_livestream(url, db)
    if not res.get("valid"):
        raise HTTPException(
            status_code=res.get("status_code", 400),
            detail=res.get("error", "Invalid YouTube livestream URL")
        )
    return res


@router.post("/auto-detect-facecam")
async def auto_detect_facecam_endpoint(req: AutoDetectFacecamRequest):
    """
    Analyzes livestream frames using OpenCV YuNet / Haar cascade to auto-detect
    the streamer's webcam / facecam region and calculate optimal gaming ROI boxes.
    Supports either direct base64 frame_data from client or stream extraction fallback.
    Completely eliminates legacy YouTube thumbnail downloads.
    """
    import base64
    import cv2
    import numpy as np
    from backend.services.facecam_detector import detect_corner_facecam

    img = None

    # 1. Primary: Decode base64 frame if provided by frontend
    if req.frame_data and req.frame_data.strip():
        try:
            b64_str = req.frame_data.strip()
            if "," in b64_str:
                b64_str = b64_str.split(",", 1)[1]
            raw_bytes = base64.b64decode(b64_str)
            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if decoded is not None and decoded.size > 0 and decoded.shape[0] > 10 and decoded.shape[1] > 10:
                img = decoded
        except Exception as e:
            logger.warning(f"Failed to decode base64 frame_data: {e}")
            img = None

    # 2. Fallback: Extract video frame from stream using FFmpeg if frame_data not provided
    if img is None:
        url = (req.youtube_url or "").strip()
        if not url:
            raise HTTPException(
                status_code=400,
                detail="Either frame_data or valid youtube_url must be provided for facecam auto-detection",
            )

        try:
            from backend.api.routes.videos import resolve_youtube_stream_url
            stream_url = await resolve_youtube_stream_url(url)
            if stream_url:
                import tempfile
                import subprocess
                import os

                fd, tmp_img = tempfile.mkstemp(suffix=".jpg")
                os.close(fd)
                try:
                    cmd = [
                        "ffmpeg", "-y",
                        "-reconnect", "1",
                        "-reconnect_streamed", "1",
                        "-reconnect_delay_max", "4",
                        "-ss", str(max(0.0, req.timestamp)),
                        "-i", stream_url,
                        "-frames:v", "1",
                        "-q:v", "2",
                        tmp_img,
                    ]
                    proc = subprocess.run(cmd, capture_output=True, timeout=15)
                    if proc.returncode == 0 and os.path.exists(tmp_img) and os.path.getsize(tmp_img) > 0:
                        img = cv2.imread(tmp_img)
                finally:
                    if os.path.exists(tmp_img):
                        try:
                            os.remove(tmp_img)
                        except OSError:
                            pass
        except Exception as e:
            logger.warning(f"Stream frame extraction failed for {url}: {e}")
            img = None

    if img is None:
        return {
            "success": True,
            "detected": False,
            "face_count": 0,
            "confidence": 0.0,
            "message": "Video frame unavailable. Default gaming layout applied.",
            "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
            "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_placement": "top-right",
        }

    # Run corner facecam detector with tight framing and optional user template calibration
    detection = detect_corner_facecam(
        img,
        min_confidence=0.45,
        tight_facecam=True,
        template_roi=req.template_roi,
    )

    if not detection or not detection.get("detected"):
        return {
            "success": True,
            "detected": False,
            "face_count": 0,
            "confidence": 0.0,
            "message": "No streamer facecam detected in video frame. Default corner facecam applied.",
            "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
            "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_placement": "top-right",
        }

    corner = detection.get("corner", "top-right")
    crop_roi = detection.get("crop_roi", {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25})
    face = detection.get("face", {})
    confidence = face.get("confidence", 0.95)

    return {
        "success": True,
        "detected": True,
        "face_count": 1,
        "confidence": confidence,
        "message": f"AI detected streamer facecam in video frame ({corner}) with {int(confidence * 100)}% confidence.",
        "facecam_roi": crop_roi,
        "gameplay_roi": {
            "x": 0.0,
            "y": 0.0,
            "width": 1.0,
            "height": 1.0,
        },
        "facecam_placement": corner,
    }


@router.post("/start")
async def start_monitoring_endpoint(req: StartMonitoringRequest, db: AsyncSession = Depends(get_db)):
    """
    Initializes a new live stream monitoring job and triggers the first processing batch.
    """
    url = req.youtube_url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="YouTube URL is required")

    # 1. Validate stream
    val_res = await validate_livestream(url, db)
    if not val_res.get("valid"):
        raise HTTPException(
            status_code=val_res.get("status_code", 400),
            detail=val_res.get("error", "Invalid URL")
        )

    if val_res.get("is_already_monitored"):
        raise HTTPException(
            status_code=409,
            detail=f"This livestream is already actively monitored (Job: {val_res.get('existing_job_id')})."
        )

    yt_id = val_res["youtube_id"]
    title = val_res["title"]
    thumb = val_res["thumbnail_url"]
    channel_name = val_res["channel_name"]
    channel_id = val_res["channel_id"]
    is_live = val_res["is_live"]
    live_status = val_res["live_status"]
    raw_dur = float(val_res["duration"] or 0.0)

    # 2. Create parent Video record (so clips in Clip table link to an authentic Video)
    video_id = str(uuid.uuid4())
    video = Video(
        id=video_id,
        title=title,
        youtube_url=url,
        youtube_id=yt_id,
        thumbnail_url=thumb,
        duration=raw_dur,
        channel_id=channel_id,
        transcription_status="pending",
        scene_detection_status="pending",
    )
    db.add(video)

    # 3. Create LiveStreamJob
    dest_channels = list(req.destination_channel_ids or [])
    if req.channel_id and req.channel_id not in dest_channels:
        dest_channels.append(req.channel_id)

    layout_data = req.gaming_layout
    if not layout_data and (req.gameplay_roi or req.facecam_roi):
        layout_data = {
            "gameplay_roi": req.gameplay_roi or {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_roi": req.facecam_roi or {"x": 0.72, "y": 0.05, "width": 0.25, "height": 0.35},
            "facecam_placement": req.facecam_placement or "bottom-right",
        }

    interval_min = max(5, min(120, int(req.monitoring_interval_minutes or 20)))
    max_clips_for_interval = max(1, int((interval_min * 60) / 30))
    safe_clips_count = max(1, min(max_clips_for_interval, req.clip_count))

    reframe_mode = req.reframe_mode or ("gaming" if layout_data else "blur")

    initial_status = "monitoring" if req.start_immediately else "configuring"
    job_id = str(uuid.uuid4())
    job = LiveStreamJob(
        id=job_id,
        video_id=video_id,
        youtube_url=url,
        youtube_id=yt_id,
        video_title=title,
        thumbnail_url=thumb,
        channel_name=channel_name,
        channel_id=channel_id,
        status=initial_status,
        live_status=live_status if live_status else ("is_live" if is_live else "not_live"),
        current_step="Starting live stream monitoring pipeline..." if req.start_immediately else "Profile initialized. Configuring profile settings & video framing...",
        total_duration=max(raw_dur, (float(req.start_offset_seconds or 0.0) + 3600.0) if float(req.start_offset_seconds or 0.0) > 0 else raw_dur),
        processed_until=max(0.0, float(req.start_offset_seconds or 0.0)),
        newly_detected_duration=0.0,
        clips_count=safe_clips_count,
        clip_generation_mode="equal_split" if req.clip_generation_mode == "equal_split" else "ai_highlights",
        reframe_mode=reframe_mode,
        gaming_layout=json.dumps(layout_data) if layout_data else None,
        caption_style=req.caption_style or "hormozi",
        monitoring_interval_minutes=interval_min,
        auto_publish=req.auto_publish,
        destination_channel_ids=(
            json.dumps({
                "youtube": dest_channels,
                "instagram": list(req.destination_instagram_account_ids or []),
                "auto_publish_instagram": bool(req.auto_publish_instagram) if req.auto_publish_instagram is not None else False,
            })
            if (req.destination_instagram_account_ids is not None or req.auto_publish_instagram is not None)
            else (json.dumps(dest_channels) if dest_channels else None)
        ),
        custom_hashtags=req.custom_hashtags or "#GTA6 #CarryMinati #GTA #gaming #viral #shorts",
        publish_privacy=req.publish_privacy or "public",
        next_check_at=datetime.now(timezone.utc) + timedelta(minutes=interval_min),
        stop_requested=False,
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    # 4. Dispatch initial background task (only if start_immediately is True)
    if req.start_immediately:
        try:
            task = process_livestream_segment_task.delay(job_id=job.id, is_initial=True)
            job.active_task_id = task.id
            await db.commit()
        except Exception as e:
            logger.error(f"Failed to enqueue livestream Celery task: {e}")

    return {
        "success": True,
        "job_id": job.id,
        "session_id": job.id,
        "task_id": job.active_task_id,
        "active_task_id": job.active_task_id,
        "video_id": video.id,
        "title": job.video_title,
        "status": job.status,
        "message": "Live stream monitoring started successfully." if req.start_immediately else "Live stream profile created in configuring mode."
    }


@router.get("/jobs")
async def list_livestream_jobs(db: AsyncSession = Depends(get_db)):
    """
    Returns all livestream jobs with summary stats.
    """
    stmt = (
        select(LiveStreamJob)
        .options(selectinload(LiveStreamJob.segments))
        .order_by(desc(LiveStreamJob.created_at))
    )
    res = await db.execute(stmt)
    jobs = res.scalars().all()

    items = []
    for j in jobs:
        # Fetch clip count for this job's video
        clip_count = 0
        if j.video_id:
            c_stmt = select(Clip).where(Clip.video_id == j.video_id)
            c_res = await db.execute(c_stmt)
            clip_count = len(c_res.scalars().all())

        items.append({
            "id": j.id,
            "video_id": j.video_id,
            "youtube_url": j.youtube_url,
            "youtube_id": j.youtube_id,
            "video_title": j.video_title,
            "thumbnail_url": j.thumbnail_url,
            "channel_name": j.channel_name,
            "channel_id": j.channel_id,
            "status": j.status,
            "live_status": j.live_status,
            "current_step": j.current_step,
            "total_duration": j.total_duration,
            "processed_until": j.processed_until,
            "clips_count": j.clips_count,
            "clip_generation_mode": j.clip_generation_mode,
            "reframe_mode": j.reframe_mode or "blur",
            "gaming_layout": json.loads(j.gaming_layout) if j.gaming_layout else None,
            "caption_style": getattr(j, "caption_style", "hormozi") or "hormozi",
            "monitoring_interval_minutes": j.monitoring_interval_minutes,
            "next_check_at": j.next_check_at.isoformat() if j.next_check_at else None,
            "last_processed_at": j.last_processed_at.isoformat() if j.last_processed_at else None,
            "stop_requested": j.stop_requested,
            "error_message": j.error_message,
            "created_at": j.created_at.isoformat() if j.created_at else None,
            "clips_generated": clip_count,
            "segments_count": len(j.segments)
        })

    return {"items": items, "total": len(items)}


@router.get("/active")
async def get_active_livestream_jobs(db: AsyncSession = Depends(get_db)):
    """
    Returns currently active livestream monitoring jobs (status: monitoring, processing, waiting).
    Used by the Live Streaming page and Main Dashboard.
    """
    stmt = (
        select(LiveStreamJob)
        .where(LiveStreamJob.status.in_(["monitoring", "processing", "waiting"]))
        .order_by(desc(LiveStreamJob.updated_at))
    )
    res = await db.execute(stmt)
    jobs = res.scalars().all()

    items = []
    for j in jobs:
        clip_count = 0
        if j.video_id:
            c_stmt = select(Clip).where(Clip.video_id == j.video_id)
            c_res = await db.execute(c_stmt)
            clip_count = len(c_res.scalars().all())

        items.append({
            "id": j.id,
            "video_id": j.video_id,
            "youtube_url": j.youtube_url,
            "youtube_id": j.youtube_id,
            "video_title": j.video_title,
            "thumbnail_url": j.thumbnail_url,
            "channel_name": j.channel_name,
            "channel_id": j.channel_id,
            "status": j.status,
            "live_status": j.live_status,
            "current_step": j.current_step,
            "total_duration": j.total_duration,
            "processed_until": j.processed_until,
            "clips_count": j.clips_count,
            "clip_generation_mode": j.clip_generation_mode,
            "reframe_mode": j.reframe_mode or "blur",
            "gaming_layout": json.loads(j.gaming_layout) if j.gaming_layout else None,
            "caption_style": getattr(j, "caption_style", "hormozi") or "hormozi",
            "monitoring_interval_minutes": j.monitoring_interval_minutes,
            "next_check_at": j.next_check_at.isoformat() if j.next_check_at else None,
            "last_processed_at": j.last_processed_at.isoformat() if j.last_processed_at else None,
            "clips_generated": clip_count,
            "created_at": j.created_at.isoformat() if j.created_at else None
        })

    return {"active_jobs": items, "count": len(items)}


@router.get("/status/{job_id}")
@router.get("/{job_id}")
async def get_livestream_job_details(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Returns comprehensive details of a live stream job: timeline, segments, and generated clips.
    """
    stmt = (
        select(LiveStreamJob)
        .options(selectinload(LiveStreamJob.segments))
        .where(LiveStreamJob.id == job_id)
    )
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    # Stale task auto-recovery check: allow up to 40 minutes for continuous HLS download, Whisper transcription and 10x 9:16 rendering
    if job.status == "processing" and job.updated_at:
        now_utc = datetime.now(timezone.utc)
        time_diff = (now_utc - job.updated_at).total_seconds()
        if time_diff > 2400:
            is_alive = False
            try:
                inspector = celery_app.control.inspect(timeout=0.8)
                active_map = inspector.active() or {}
                for host_tasks in active_map.values():
                    for t in host_tasks:
                        if t.get("id") == job.active_task_id:
                            is_alive = True
                            break
                    if is_alive:
                        break
            except Exception:
                pass
            if not is_alive:
                logger.warning(f"[LiveStreamRoute] Auto-recovering stranded job {job.id} (inactive for {int(time_diff)}s). Resetting to waiting.")
                job.status = "waiting"
                job.current_step = f"Monitoring active. Waiting for next cycle (Next check in {job.monitoring_interval_minutes}m)."
                job.next_check_at = now_utc + timedelta(minutes=int(job.monitoring_interval_minutes or 20))
                await db.commit()

    # Fetch generated clips
    clips_list = []
    if job.video_id:
        c_stmt = select(Clip).where(Clip.video_id == job.video_id).order_by(desc(Clip.created_at))
        c_res = await db.execute(c_stmt)
        for c in c_res.scalars().all():
            clips_list.append({
                "id": c.id,
                "video_id": c.video_id,
                "title": c.title,
                "description": c.description,
                "start_time": c.start_time,
                "end_time": c.end_time,
                "duration": c.duration,
                "score": c.score,
                "output_path": c.output_path,
                "thumbnail_path": c.thumbnail_path,
                "status": c.status,
                "publish_status": c.publish_status,
                "publish_stage": c.publish_stage,
                "grace_period_expires_at": c.grace_period_expires_at.isoformat() if getattr(c, "grace_period_expires_at", None) else None,
                "caption_style": getattr(c, "caption_style", "hormozi") or "hormozi",
                "transcript_segment": c.transcript_segment,
                "tags": c.tags,
                "youtube_short_id": c.youtube_short_id,
                "created_at": c.created_at.isoformat() if c.created_at else None
            })

    # Format segments
    segments_list = []
    for s in job.segments:
        segments_list.append({
            "id": s.id,
            "segment_index": s.segment_index,
            "start_time": s.start_time,
            "end_time": s.end_time,
            "duration": s.duration,
            "clips_generated": s.clips_generated,
            "status": s.status,
            "created_at": s.created_at.isoformat() if s.created_at else None
        })

    return {
        "id": job.id,
        "session_id": job.id,
        "job_id": job.id,
        "task_id": job.active_task_id,
        "active_task_id": job.active_task_id,
        "video_id": job.video_id,
        "youtube_url": job.youtube_url,
        "youtube_id": job.youtube_id,
        "video_title": job.video_title,
        "thumbnail_url": job.thumbnail_url,
        "channel_name": job.channel_name,
        "channel_id": job.channel_id,
        "status": job.status,
        "live_status": job.live_status,
        "current_step": job.current_step,
        "total_duration": job.total_duration,
        "processed_until": job.processed_until,
        "newly_detected_duration": job.newly_detected_duration,
        "clips_count": job.clips_count,
        "clip_generation_mode": job.clip_generation_mode,
        "reframe_mode": job.reframe_mode or "blur",
        "gaming_layout": json.loads(job.gaming_layout) if job.gaming_layout else None,
        "caption_style": getattr(job, "caption_style", "hormozi") or "hormozi",
        "destination_channel_ids": (
            json.loads(job.destination_channel_ids).get("youtube", [])
            if (getattr(job, "destination_channel_ids", None) and isinstance(json.loads(job.destination_channel_ids), dict))
            else (json.loads(job.destination_channel_ids) if getattr(job, "destination_channel_ids", None) else [])
        ),
        "destination_instagram_account_ids": (
            json.loads(job.destination_channel_ids).get("instagram", [])
            if (getattr(job, "destination_channel_ids", None) and isinstance(json.loads(job.destination_channel_ids), dict))
            else []
        ),
        "auto_publish_instagram": (
            json.loads(job.destination_channel_ids).get("auto_publish_instagram", False)
            if (getattr(job, "destination_channel_ids", None) and isinstance(json.loads(job.destination_channel_ids), dict))
            else False
        ),
        "monitoring_interval_minutes": job.monitoring_interval_minutes,
        "next_check_at": job.next_check_at.isoformat() if job.next_check_at else None,
        "last_processed_at": job.last_processed_at.isoformat() if job.last_processed_at else None,
        "stop_requested": job.stop_requested,
        "error_message": job.error_message,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "updated_at": job.updated_at.isoformat() if job.updated_at else None,
        "segments": segments_list,
        "clips": clips_list,
        "clips_generated_count": len(clips_list)
    }


@router.post("/{job_id}/stop")
async def stop_monitoring_endpoint(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Prominently stops monitoring for a live stream.
    Cancels future scheduled checks, safely handles running tasks, preserves completed clips & checkpoints.
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    job.stop_requested = True
    job.status = "stopped"
    job.current_step = "Monitoring stopped by user. Checkpoint and clips preserved."
    job.next_check_at = None

    # Revoke Celery task if running
    if job.active_task_id:
        try:
            celery_app.control.revoke(job.active_task_id, terminate=False)
        except Exception as e:
            logger.warning(f"Failed to revoke task {job.active_task_id}: {e}")

    await db.commit()
    await db.refresh(job)

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
        "message": "Monitoring stopped successfully. All clips and checkpoints have been preserved."
    }


@router.post("/{job_id}/resume")
async def resume_monitoring_endpoint(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Resumes monitoring from the last successful checkpoint.
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    if job.status in ["monitoring", "processing"]:
        return {"success": True, "message": "Job is already active."}

    job.stop_requested = False
    job.status = "processing"
    job.current_step = f"Resuming live stream monitoring from checkpoint ({job.processed_until:.1f}s)..."
    job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=job.monitoring_interval_minutes)
    await db.commit()

    # Enqueue segment processing task
    try:
        task = process_livestream_segment_task.delay(job_id=job.id, is_initial=False)
        job.active_task_id = task.id
        await db.commit()
    except Exception as e:
        logger.error(f"Failed to enqueue resume task: {e}")

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
        "message": f"Monitoring resumed from {job.processed_until:.1f}s checkpoint."
    }


@router.delete("/{job_id}")
async def delete_livestream_job(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Deletes a live stream monitoring record.
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    job.stop_requested = True
    if job.active_task_id:
        try:
            celery_app.control.revoke(job.active_task_id, terminate=True)
        except Exception:
            pass

    await db.delete(job)
    await db.commit()
    return {"success": True, "message": "Live stream job deleted"}


@router.post("/{job_id}/check-now")
async def check_livestream_now_endpoint(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Manually triggers an immediate capture and processing cycle of the latest footage
    without waiting for the scheduled 20-minute timer.
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    job.status = "processing"
    job.stop_requested = False
    job.current_step = "Immediate check triggered. Capturing newly available footage..."
    await db.commit()

    try:
        task = process_livestream_segment_task.delay(job_id=job.id, is_initial=False)
        job.active_task_id = task.id
        await db.commit()
    except Exception as e:
        logger.error(f"Failed to enqueue check-now task: {e}")

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
        "message": "Immediate footage check triggered."
    }


class UpdateLiveStreamLayoutRequest(BaseModel):
    gaming_layout: Optional[Dict[str, Any]] = None
    reframe_mode: Optional[str] = "gaming"
    gameplay_roi: Optional[Dict[str, Any]] = None
    facecam_roi: Optional[Dict[str, Any]] = None
    facecam_placement: Optional[str] = None
    facecam_output_rect: Optional[Dict[str, Any]] = None
    launch_monitoring: Optional[bool] = False


@router.patch("/{job_id}/layout")
async def update_livestream_layout_endpoint(
    job_id: str,
    req: UpdateLiveStreamLayoutRequest,
    db: AsyncSession = Depends(get_db)
):
    """
    Updates the gaming framing layout (and reframe mode) for an active or existing live stream job.
    Validates coordinates via validate_gaming_layout and persists to database so future cycles
    immediately use the updated layout.
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    layout_data = req.gaming_layout
    if not layout_data and req.gameplay_roi and req.facecam_roi:
        layout_data = {
            "mode": "gaming",
            "gameplay_roi": req.gameplay_roi,
            "facecam_roi": req.facecam_roi,
            "facecam_placement": req.facecam_placement or "bottom-right",
        }
        if req.facecam_output_rect:
            layout_data["facecam_output_rect"] = req.facecam_output_rect

    target_reframe_mode = req.reframe_mode or ("gaming" if layout_data else "blur")

    if target_reframe_mode == "gaming":
        if not layout_data:
            raise HTTPException(status_code=422, detail="gaming_layout is required when reframe_mode is gaming")
        try:
            validate_gaming_layout(layout_data)
        except (ValueError, TypeError) as ve:
            raise HTTPException(status_code=422, detail=f"Invalid gaming_layout configuration: {str(ve)}")

    job.reframe_mode = target_reframe_mode
    if layout_data and target_reframe_mode == "gaming":
        job.gaming_layout = json.dumps(layout_data)
    elif target_reframe_mode == "blur":
        job.gaming_layout = None

    launched = False
    should_launch = bool(req.launch_monitoring or job.status == "configuring")
    if should_launch:
        job.status = "processing"
        job.current_step = "Framing confirmed. Live stream monitoring started."
        try:
            task = process_livestream_segment_task.delay(job_id=job.id, is_initial=True)
            job.active_task_id = task.id
            launched = True
        except Exception as e:
            logger.error(f"Failed to launch live stream monitoring on layout update: {e}")

    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(job)

    msg = "Live stream monitoring started." if (req.launch_monitoring or launched) else "Live stream layout updated successfully."
    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
        "reframe_mode": job.reframe_mode,
        "gaming_layout": json.loads(job.gaming_layout) if job.gaming_layout else None,
        "message": msg
    }


class UpdateLiveStreamSettingsRequest(BaseModel):
    monitoring_interval_minutes: Optional[int] = None
    clips_count: Optional[Union[int, str]] = None
    clip_duration: Optional[int] = None
    clip_generation_mode: Optional[str] = None
    destination_channel_ids: Optional[List[str]] = None
    destination_instagram_account_ids: Optional[List[str]] = None
    auto_publish_instagram: Optional[bool] = None
    caption_style: Optional[str] = None
    custom_hashtags: Optional[str] = None
    publish_privacy: Optional[str] = None
    reframe_mode: Optional[str] = None
    facecam_shape: Optional[str] = None
    gaming_layout: Optional[Dict[str, Any]] = None


@router.patch("/{job_id}/settings")
@router.post("/{job_id}/settings")
async def update_livestream_settings_endpoint(
    job_id: str,
    req: UpdateLiveStreamSettingsRequest,
    db: AsyncSession = Depends(get_db)
):
    """
    Atomically updates configuration settings for a live stream profile (job):
    - monitoring_interval_minutes (check interval)
    - clips_count (target clips per cycle, or None for Auto)
    - clip_duration (target clip length)
    - clip_generation_mode (AI highlights vs equal split)
    - destination_channel_ids (connected YouTube destination channels)
    - caption_style (caption styling preset)
    - custom_hashtags (custom hashtags)
    - publish_privacy (public, private, unlisted)
    - reframe_mode (gaming vs blur)
    - facecam_shape (squircle, circle, chamfer, rectangle)
    - gaming_layout (ROI coordinates & placement)
    """
    stmt = select(LiveStreamJob).where(LiveStreamJob.id == job_id)
    res = await db.execute(stmt)
    job = res.scalars().first()
    if not job:
        raise HTTPException(status_code=404, detail="Live stream job not found")

    if req.monitoring_interval_minutes is not None:
        if req.monitoring_interval_minutes < 1:
            raise HTTPException(status_code=422, detail="monitoring_interval_minutes must be at least 1")
        old_interval = job.monitoring_interval_minutes
        job.monitoring_interval_minutes = req.monitoring_interval_minutes
        if job.status == "waiting" and (job.next_check_at is None or old_interval != req.monitoring_interval_minutes):
            base_time = job.last_processed_at or datetime.now(timezone.utc)
            job.next_check_at = base_time + timedelta(minutes=req.monitoring_interval_minutes)

    if "clips_count" in req.model_fields_set:
        if req.clips_count is None or str(req.clips_count).lower() in ("null", "none", "auto", ""):
            job.clips_count = None
        else:
            try:
                cnt = int(req.clips_count)
                if cnt < 1 or cnt > 50:
                    raise HTTPException(status_code=422, detail="clips_count must be between 1 and 50")
                job.clips_count = cnt
            except ValueError:
                job.clips_count = None

    if req.clip_generation_mode is not None:
        if req.clip_generation_mode not in ("ai_highlights", "equal_split"):
            raise HTTPException(status_code=422, detail="clip_generation_mode must be 'ai_highlights' or 'equal_split'")
        job.clip_generation_mode = req.clip_generation_mode

    if req.caption_style is not None:
        job.caption_style = req.caption_style

    if req.custom_hashtags is not None:
        job.custom_hashtags = req.custom_hashtags

    if req.publish_privacy is not None:
        if req.publish_privacy not in ("public", "private", "unlisted"):
            raise HTTPException(status_code=422, detail="publish_privacy must be 'public', 'private', or 'unlisted'")
        job.publish_privacy = req.publish_privacy

    if req.destination_channel_ids is not None or req.destination_instagram_account_ids is not None or req.auto_publish_instagram is not None:
        dest_data = {}
        if job.destination_channel_ids:
            try:
                raw_d = json.loads(job.destination_channel_ids)
                if isinstance(raw_d, dict):
                    dest_data = raw_d
                elif isinstance(raw_d, list):
                    dest_data = {"youtube": raw_d, "instagram": []}
            except Exception:
                dest_data = {}

        if req.destination_channel_ids is not None:
            dest_data["youtube"] = req.destination_channel_ids
            if len(req.destination_channel_ids) > 0:
                job.auto_publish = True

        if req.destination_instagram_account_ids is not None:
            dest_data["instagram"] = req.destination_instagram_account_ids

        if req.auto_publish_instagram is not None:
            dest_data["auto_publish_instagram"] = req.auto_publish_instagram

        job.destination_channel_ids = json.dumps(dest_data)

    if req.reframe_mode is not None:
        if req.reframe_mode not in ("gaming", "blur"):
            raise HTTPException(status_code=422, detail="reframe_mode must be 'gaming' or 'blur'")
        job.reframe_mode = req.reframe_mode

    # Handle gaming layout and facecam shape
    current_layout = None
    if job.gaming_layout:
        try:
            current_layout = json.loads(job.gaming_layout)
        except Exception:
            current_layout = None

    if req.gaming_layout is not None:
        current_layout = req.gaming_layout

    if req.facecam_shape is not None:
        if not current_layout:
            current_layout = {
                "mode": "gaming",
                "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
                "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
                "facecam_placement": "top-right"
            }
        current_layout["facecam_shape"] = req.facecam_shape

    if req.clip_duration is not None:
        if req.clip_duration < 10 or req.clip_duration > 180:
            raise HTTPException(status_code=422, detail="clip_duration must be between 10 and 180 seconds")
        if not current_layout:
            current_layout = {}
        current_layout["clip_duration"] = req.clip_duration

    if current_layout:
        if job.reframe_mode == "gaming":
            try:
                validate_gaming_layout(current_layout)
            except (ValueError, TypeError) as ve:
                raise HTTPException(status_code=422, detail=f"Invalid gaming_layout: {str(ve)}")
        job.gaming_layout = json.dumps(current_layout)

    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(job)

    raw_dest = json.loads(job.destination_channel_ids) if job.destination_channel_ids else []
    if isinstance(raw_dest, dict):
        yt_dest = raw_dest.get("youtube", [])
        ig_dest = raw_dest.get("instagram", [])
        auto_pub_ig = raw_dest.get("auto_publish_instagram", len(ig_dest) > 0)
    else:
        yt_dest = raw_dest if isinstance(raw_dest, list) else []
        ig_dest = []
        auto_pub_ig = False

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
        "monitoring_interval_minutes": job.monitoring_interval_minutes,
        "clips_count": job.clips_count,
        "clip_generation_mode": job.clip_generation_mode,
        "caption_style": job.caption_style,
        "custom_hashtags": job.custom_hashtags,
        "publish_privacy": job.publish_privacy,
        "destination_channel_ids": yt_dest,
        "destination_instagram_account_ids": ig_dest,
        "auto_publish_instagram": auto_pub_ig,
        "reframe_mode": job.reframe_mode,
        "gaming_layout": json.loads(job.gaming_layout) if job.gaming_layout else None,
        "message": "Live stream settings updated successfully."
    }

