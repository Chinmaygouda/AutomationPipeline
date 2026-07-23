"""API Routes — Clips management"""
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, outerjoin
from backend.models.database import get_db
from backend.models.models import Clip, Video
from pydantic import BaseModel

router = APIRouter(prefix="/api/clips", tags=["clips"])


class UpdateClipRequest(BaseModel):
    title: str | None = None
    description: str | None = None


@router.get("/")
async def list_clips(video_id: str | None = None, db: AsyncSession = Depends(get_db)):
    """List all generated clips, optionally filtered by video.
    JOINs with the Video table to include source_title and source_url.
    """
    query = (
        select(Clip, Video.title.label("source_title"), Video.youtube_url.label("source_url"))
        .outerjoin(Video, Clip.video_id == Video.id)
        .order_by(desc(Clip.created_at))  # newest clips first by default
    )
    if video_id:
        query = query.where(Clip.video_id == video_id)

    result = await db.execute(query.limit(100))
    rows = result.all()  # each row is (Clip, source_title, source_url)

    return [
        {
            "id": c.id,
            "video_id": c.video_id,
            "title": c.title,
            "description": c.description,
            "duration": c.duration,
            "score": c.score,
            "start_time": c.start_time,
            "end_time": c.end_time,
            "thumbnail_path": c.thumbnail_path,
            "output_path": c.output_path,
            "publish_status": c.publish_status,
            "youtube_short_id": c.youtube_short_id,
            "created_at": c.created_at.isoformat() if c.created_at else None,
            # ── source video info ──────────────────────────────────────
            "source_title": source_title,
            "source_url": source_url,
        }
        for c, source_title, source_url in rows
    ]


@router.get("/{clip_id}")
async def get_clip(clip_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    return clip


@router.patch("/{clip_id}")
async def update_clip(clip_id: str, body: UpdateClipRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    if body.title is not None:
        clip.title = body.title
    if body.description is not None:
        clip.description = body.description
    await db.commit()
    return {"message": "Clip updated"}


@router.delete("/{clip_id}")
async def delete_clip(clip_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    # Delete files
    for path in [clip.output_path, clip.thumbnail_path]:
        if path and Path(path).exists():
            Path(path).unlink(missing_ok=True)
    await db.delete(clip)
    await db.commit()
    return {"message": "Clip deleted"}


@router.get("/{clip_id}/download")
async def download_clip(clip_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip or not clip.output_path:
        raise HTTPException(status_code=404, detail="Clip file not found")
    path = Path(clip.output_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Clip file not found on disk")
    return FileResponse(str(path), media_type="video/mp4", filename=f"{clip.title}.mp4")


@router.get("/{clip_id}/thumbnail")
async def get_thumbnail(clip_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip or not clip.thumbnail_path:
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    path = Path(clip.thumbnail_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not found on disk")
    return FileResponse(str(path), media_type="image/jpeg")
