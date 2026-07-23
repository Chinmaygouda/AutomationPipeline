"""
API Routes — Videos (upload + URL input)
"""
import uuid
import shutil
from pathlib import Path
from fastapi import APIRouter, UploadFile, File, Form, Depends, HTTPException, BackgroundTasks
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from backend.models.database import get_db
from backend.models.models import Video, Job, JobStatus
from backend.core.config import settings
from backend.services.downloader import get_video_info, extract_youtube_id
from datetime import datetime

router = APIRouter(prefix="/api/videos", tags=["videos"])


@router.post("/url")
async def process_youtube_url(
    url: str = Form(...),
    clips_count: int = Form(3),
    clip_mode: str = Form("ai_highlights"),
    db: AsyncSession = Depends(get_db)
):
    """Submit a YouTube URL for processing."""
    from backend.tasks.process_video import process_video_task

    # Validate URL
    yt_id = extract_youtube_id(url)
    if not yt_id:
        raise HTTPException(status_code=400, detail="Invalid YouTube URL")

    # Clean up existing processed records for this YouTube ID if they exist to allow reprocessing
    from sqlalchemy import delete, update
    from backend.models.models import Clip
    
    existing_videos_result = await db.execute(select(Video).where(Video.youtube_id == yt_id))
    existing_videos = existing_videos_result.scalars().all()
    for ev in existing_videos:
        await db.execute(delete(Clip).where(Clip.video_id == ev.id))
        await db.delete(ev)

    # Mark any other active jobs for this video URL as superseded
    await db.execute(
        update(Job)
        .where(
            Job.source_url == url,
            Job.status.not_in(["done", "failed"])
        )
        .values(
            status="failed",
            error_message="Superseded by a new processing request.",
            current_step="Superseded",
        )
    )
    await db.commit()

    # Create job record
    job_id = str(uuid.uuid4())
    job = Job(
        id=job_id,
        status=JobStatus.PENDING,
        progress=0,
        current_step="Queued",
        source_url=url,
        source_title=f"youtube.com/watch?v={yt_id}",
    )
    db.add(job)
    await db.commit()

    # Dispatch Celery task
    task = process_video_task.apply_async(
        kwargs={"youtube_url": url, "job_id": job_id, "clips_count": clips_count, "clip_mode": clip_mode},
        task_id=job_id
    )
    job.celery_task_id = task.id
    await db.commit()

    return {"job_id": job_id, "message": "Processing started", "url": url}


@router.post("/upload")
async def upload_video_file(
    file: UploadFile = File(...),
    clips_count: int = Form(3),
    clip_mode: str = Form("ai_highlights"),
    db: AsyncSession = Depends(get_db)
):
    """Upload a local MP4/MOV file for processing."""
    from backend.tasks.process_video import process_video_task

    if not file.filename.lower().endswith((".mp4", ".mov", ".avi", ".mkv", ".webm")):
        raise HTTPException(status_code=400, detail="Unsupported file format. Use MP4, MOV, AVI, MKV, or WebM")

    # Save uploaded file
    video_id = str(uuid.uuid4())
    upload_dir = settings.UPLOAD_DIR / video_id
    upload_dir.mkdir(parents=True, exist_ok=True)
    file_path = upload_dir / "video.mp4"

    with open(file_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # Create job record
    job_id = str(uuid.uuid4())
    job = Job(
        id=job_id,
        status=JobStatus.PENDING,
        progress=0,
        current_step="Queued",
        source_url=file.filename,
        source_title=file.filename,
    )
    db.add(job)
    await db.commit()

    # Dispatch
    task = process_video_task.apply_async(
        kwargs={"local_path": str(file_path), "job_id": job_id, "clips_count": clips_count, "clip_mode": clip_mode},
        task_id=job_id
    )
    job.celery_task_id = task.id
    await db.commit()

    return {"job_id": job_id, "message": "Upload received, processing started"}


@router.get("/")
async def list_videos(db: AsyncSession = Depends(get_db)):
    """List all processed videos."""
    result = await db.execute(select(Video).order_by(desc(Video.created_at)).limit(50))
    videos = result.scalars().all()
    return [
        {
            "id": v.id,
            "title": v.title,
            "youtube_url": v.youtube_url,
            "youtube_id": v.youtube_id,
            "duration": v.duration,
            "thumbnail_url": v.thumbnail_url,
            "created_at": v.created_at.isoformat() if v.created_at else None,
        }
        for v in videos
    ]


@router.get("/{video_id}")
async def get_video(video_id: str, db: AsyncSession = Depends(get_db)):
    """Get a specific video by ID."""
    result = await db.execute(select(Video).where(Video.id == video_id))
    video = result.scalar_one_or_none()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    return video
