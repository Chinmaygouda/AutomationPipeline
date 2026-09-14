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
    num_clips: int | None = Form(None),
    clips_count: int | None = Form(3),
    reframe_mode: str | None = Form(None),
    hook_title: bool | None = Form(None),
    clip_mode: str | None = Form("ai_highlights"),
    max_clip_duration: int | None = Form(None),
    enable_broll: bool = Form(False),
    enable_hook: bool = Form(False),
    target_language: str | None = Form(None),
    db: AsyncSession = Depends(get_db)
):
    """Submit a YouTube URL for processing."""
    from backend.tasks.orchestration import start_video_processing_task

    # Validate URL
    yt_id = extract_youtube_id(url)
    if not yt_id:
        raise HTTPException(status_code=400, detail="Invalid YouTube URL")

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
    task = start_video_processing_task.apply_async(
        kwargs={
            "youtube_url": url,
            "job_id": job_id,
            "num_clips": num_clips or clips_count,
            "clips_count": clips_count or num_clips,
            "reframe_mode": reframe_mode,
            "hook_title": hook_title,
            "clip_mode": clip_mode,
            "max_clip_duration": max_clip_duration,
            "enable_broll": enable_broll,
            "enable_hook": enable_hook,
            "target_language": target_language,
        },
        task_id=job_id
    )
    job.celery_task_id = task.id
    await db.commit()

    return {"job_id": job_id, "message": "Processing started", "url": url}


from pydantic import BaseModel, HttpUrl

class BatchURLRequest(BaseModel):
    urls: list[str]
    clips_count: int | None = 3
    clip_mode: str | None = "ai_highlights"
    max_clip_duration: int | None = 49
    enable_broll: bool | None = False
    enable_hook: bool | None = False
    target_language: str | None = "none"

@router.post("/batch")
async def process_youtube_urls_batch(
    req: BatchURLRequest,
    db: AsyncSession = Depends(get_db)
):
    """
    Submit multiple YouTube URLs for batch processing.
    POST /api/videos/batch
    Body: { "urls": ["https://...", "https://..."], "clips_count": 3 }
    """
    from backend.tasks.orchestration import start_video_processing_task

    if not req.urls:
        raise HTTPException(status_code=400, detail="No URLs provided in batch request")

    results = []
    skipped = []

    for raw_url in req.urls:
        url = raw_url.strip()
        if not url:
            continue
        yt_id = extract_youtube_id(url)
        if not yt_id:
            skipped.append({"url": url, "reason": "Invalid YouTube URL"})
            continue

        job_id = str(uuid.uuid4())
        job = Job(
            id=job_id,
            status=JobStatus.PENDING,
            progress=0,
            current_step="Queued (Batch)",
            source_url=url,
            source_title=f"youtube.com/watch?v={yt_id}",
        )
        db.add(job)
        await db.commit()

        task = start_video_processing_task.apply_async(
            kwargs={
                "youtube_url": url,
                "job_id": job_id,
                "num_clips": req.clips_count,
                "clips_count": req.clips_count,
                "clip_mode": req.clip_mode or "ai_highlights",
                "max_clip_duration": req.max_clip_duration,
                "enable_broll": req.enable_broll or False,
                "enable_hook": req.enable_hook or False,
                "target_language": req.target_language,
            },
            task_id=job_id
        )
        job.celery_task_id = task.id
        await db.commit()

        results.append({
            "job_id": job_id,
            "url": url,
            "youtube_id": yt_id,
            "status": "queued"
        })

    return {
        "status": "batch_submitted",
        "total_submitted": len(req.urls),
        "total_queued": len(results),
        "total_skipped": len(skipped),
        "jobs": results,
        "skipped": skipped,
    }



@router.post("/upload")
async def upload_video_file(
    file: UploadFile = File(...),
    num_clips: int | None = Form(None),
    clips_count: int | None = Form(3),
    reframe_mode: str | None = Form(None),
    hook_title: bool | None = Form(None),
    clip_mode: str | None = Form("ai_highlights"),
    max_clip_duration: int | None = Form(None),
    enable_broll: bool = Form(False),
    enable_hook: bool = Form(False),
    target_language: str | None = Form(None),
    db: AsyncSession = Depends(get_db)
):
    """Upload a local MP4/MOV file for processing."""
    from backend.tasks.orchestration import start_video_processing_task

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

    task = start_video_processing_task.apply_async(
        kwargs={
            "local_path": str(file_path),
            "job_id": job_id,
            "num_clips": num_clips or clips_count,
            "clips_count": clips_count or num_clips,
            "reframe_mode": reframe_mode,
            "hook_title": hook_title,
            "clip_mode": clip_mode,
            "max_clip_duration": max_clip_duration,
            "enable_broll": enable_broll,
            "enable_hook": enable_hook,
            "target_language": target_language,
        },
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
