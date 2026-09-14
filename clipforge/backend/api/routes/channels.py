"""API Routes — Channel Automation"""
import uuid
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from pydantic import BaseModel
from backend.models.database import get_db
from backend.models.models import Channel
from backend.services.downloader import get_channel_videos
from backend.core.config import settings
from backend.models.db_sync import create_job_sync

router = APIRouter(prefix="/api/channels", tags=["channels"])


class AddChannelRequest(BaseModel):
    channel_url: str
    auto_clip: bool = True
    auto_publish: bool = False


class UpdateChannelRequest(BaseModel):
    auto_clip: bool | None = None
    auto_publish: bool | None = None
    is_active: bool | None = None


@router.post("/")
async def add_channel(body: AddChannelRequest, db: AsyncSession = Depends(get_db)):
    """Add a YouTube channel for monitoring."""
    # Fetch basic channel info via yt-dlp
    try:
        videos = await get_channel_videos(body.channel_url, max_results=1)
        channel_name = "Unknown Channel"
        channel_id = str(uuid.uuid4())[:8]
        if videos:
            channel_name = videos[0].get("channel", videos[0].get("uploader", "Unknown Channel"))
            channel_id = videos[0].get("channel_id", channel_id)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not fetch channel info: {e}")

    # Check if already added
    existing = await db.execute(
        select(Channel).where(Channel.youtube_channel_id == channel_id)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Channel already being monitored")

    channel = Channel(
        id=str(uuid.uuid4()),
        youtube_channel_id=channel_id,
        channel_name=channel_name,
        channel_url=body.channel_url,
        auto_clip=body.auto_clip,
        auto_publish=body.auto_publish,
    )
    db.add(channel)
    await db.commit()
    return {"message": "Channel added", "channel_name": channel_name, "id": channel.id}


@router.get("/")
async def list_channels(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Channel).order_by(desc(Channel.created_at)))
    channels = result.scalars().all()
    return [
        {
            "id": c.id,
            "channel_name": c.channel_name,
            "channel_url": c.channel_url,
            "youtube_channel_id": c.youtube_channel_id,
            "thumbnail_url": c.thumbnail_url,
            "is_active": c.is_active,
            "auto_clip": c.auto_clip,
            "auto_publish": c.auto_publish,
            "last_checked_at": c.last_checked_at.isoformat() if c.last_checked_at else None,
            "clips_generated": c.clips_generated,
            "created_at": c.created_at.isoformat() if c.created_at else None,
        }
        for c in channels
    ]


@router.patch("/{channel_id}")
async def update_channel(channel_id: str, body: UpdateChannelRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Channel).where(Channel.id == channel_id))
    channel = result.scalar_one_or_none()
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    if body.auto_clip is not None:
        channel.auto_clip = body.auto_clip
    if body.auto_publish is not None:
        channel.auto_publish = body.auto_publish
    if body.is_active is not None:
        channel.is_active = body.is_active
    await db.commit()
    return {"message": "Channel updated"}


@router.delete("/{channel_id}")
async def delete_channel(channel_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Channel).where(Channel.id == channel_id))
    channel = result.scalar_one_or_none()
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    await db.delete(channel)
    await db.commit()
    return {"message": "Channel removed"}


@router.post("/{channel_id}/check-now")
async def check_channel_now(channel_id: str, db: AsyncSession = Depends(get_db)):
    """Manually trigger a channel check and immediately queue pipeline tasks for new videos."""
    result = await db.execute(select(Channel).where(Channel.id == channel_id))
    channel = result.scalar_one_or_none()
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")

    from backend.services.channel_monitor import check_channel_for_new_videos
    from backend.tasks.orchestration import start_video_processing_task

    new_ids = await check_channel_for_new_videos(channel, db)

    dispatched_jobs = []
    for yt_id in new_ids:
        url = f"https://www.youtube.com/watch?v={yt_id}"
        job_id = str(uuid.uuid4())

        # Create a tracked Job row before dispatching using our centralized helper
        create_job_sync(job_id, url)

        start_video_processing_task.apply_async(
            kwargs={
                "youtube_url": url,
                "job_id": job_id,
                "auto_publish": channel.auto_publish,
                "channel_id": channel.id,
            },
            task_id=job_id
        )
        dispatched_jobs.append({"url": url, "job_id": job_id})

    return {
        "new_videos_found": len(new_ids),
        "video_ids": new_ids,
        "jobs": dispatched_jobs,
    }
