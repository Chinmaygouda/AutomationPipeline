"""
Channel Monitor — watches YouTube channels for new videos and auto-triggers pipeline
"""
import asyncio
import uuid
from datetime import datetime
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from backend.models.models import Channel, Video
from backend.services.downloader import get_channel_videos
from backend.core.config import settings
from backend.models.db_sync import create_job_sync


async def check_channel_for_new_videos(channel: Channel, db: AsyncSession) -> list[str]:
    """
    Check a monitored channel for new videos.
    Returns list of new YouTube video IDs to process.
    """
    try:
        videos = await get_channel_videos(channel.channel_url, max_results=3)
    except Exception as e:
        print(f"[Monitor] Failed to fetch channel {channel.channel_name}: {e}")
        return []

    new_video_ids = []
    for video in videos:
        yt_id = video.get("id") or video.get("url", "").split("v=")[-1]
        if not yt_id:
            continue

        # Check if already processed
        existing = await db.execute(
            select(Video).where(Video.youtube_id == yt_id)
        )
        if existing.scalar_one_or_none():
            continue

        # Skip if it's the same as last known video (first run)
        if channel.last_video_id == yt_id:
            continue

        new_video_ids.append(yt_id)

    # Update last checked
    channel.last_checked_at = datetime.utcnow()
    if new_video_ids:
        channel.last_video_id = new_video_ids[0]
    await db.commit()

    return new_video_ids


async def run_channel_monitor(db: AsyncSession):
    """
    Main monitoring loop — checks all active channels for new videos.
    Called by APScheduler every N minutes.
    """
    from backend.tasks.orchestration import start_video_processing_task

    result = await db.execute(
        select(Channel).where(Channel.is_active == True, Channel.auto_clip == True)
    )
    channels = result.scalars().all()

    print(f"[Monitor] Checking {len(channels)} channels...")

    for channel in channels:
        new_ids = await check_channel_for_new_videos(channel, db)
        for yt_id in new_ids:
            url = f"https://www.youtube.com/watch?v={yt_id}"
            print(f"[Monitor] New video found: {url} — queuing pipeline")

            # Create a tracked Job row BEFORE dispatching so the UI can show progress
            job_id = str(uuid.uuid4())
            create_job_sync(job_id, url)

            # We use apply_async so we can capture the task_id explicitly
            task = start_video_processing_task.apply_async(
                kwargs={
                    "job_id": job_id,
                    "youtube_url": url,
                    "channel_id": channel.id,
                    "auto_publish": channel.auto_publish
                },
                task_id=job_id
            )
            # NOTE: clips_generated is intentionally NOT incremented here.
            # It will be incremented only after actual clip records are saved (Issue 7).

    await db.commit()
    print(f"[Monitor] Done checking channels.")
