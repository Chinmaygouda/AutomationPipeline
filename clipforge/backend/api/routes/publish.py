"""API Routes — YouTube Publishing"""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from pathlib import Path
from backend.models.database import get_db
from backend.models.models import Clip

router = APIRouter(prefix="/api/publish", tags=["publish"])


class PublishRequest(BaseModel):
    clip_id: str
    title: str | None = None
    description: str | None = None
    privacy: str = "public"
    scheduled_at: str | None = None


class OAuthCallbackRequest(BaseModel):
    code: str


@router.get("/auth-status")
async def auth_status():
    """Check if YouTube OAuth is configured."""
    from backend.services.publisher import check_auth_status, get_oauth_url
    is_auth = check_auth_status()
    return {
        "authenticated": is_auth,
        "oauth_url": get_oauth_url() if not is_auth else None,
    }


@router.get("/oauth-url")
async def get_oauth_url():
    from backend.services.publisher import get_oauth_url
    url = get_oauth_url()
    if not url:
        raise HTTPException(status_code=400, detail="YouTube API credentials not configured in .env")
    return {"url": url}


@router.post("/publish-now")
async def publish_now(body: PublishRequest, db: AsyncSession = Depends(get_db)):
    """Immediately publish a clip to YouTube Shorts."""
    from backend.services.publisher import upload_short

    result = await db.execute(select(Clip).where(Clip.id == body.clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    if not clip.output_path or not Path(clip.output_path).exists():
        raise HTTPException(status_code=400, detail="Clip video file not found")

    try:
        publish_result = upload_short(
            video_path=Path(clip.output_path),
            title=body.title or clip.title,
            description=body.description or clip.transcript_segment or "",
            thumbnail_path=Path(clip.thumbnail_path) if clip.thumbnail_path else None,
            privacy=body.privacy,
        )
        clip.publish_status = "published"
        clip.youtube_short_id = publish_result["id"]
        clip.published_at = datetime.utcnow()
        await db.commit()
        return {
            "message": "Published successfully",
            "youtube_url": publish_result["url"],
            "video_id": publish_result["id"],
        }
    except ValueError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")


@router.post("/schedule")
async def schedule_publish(body: PublishRequest, db: AsyncSession = Depends(get_db)):
    """Schedule a clip for later publishing."""
    result = await db.execute(select(Clip).where(Clip.id == body.clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    scheduled_time = datetime.fromisoformat(body.scheduled_at) if body.scheduled_at else None
    clip.publish_status = "queued"
    clip.scheduled_at = scheduled_time
    if body.title:
        clip.title = body.title
    if body.description:
        clip.description = body.description
    await db.commit()
    return {"message": "Clip scheduled", "scheduled_at": scheduled_time.isoformat() if scheduled_time else None}


@router.get("/queue")
async def get_publish_queue(db: AsyncSession = Depends(get_db)):
    """Get all clips in the publish queue."""
    result = await db.execute(
        select(Clip).where(Clip.publish_status.in_(["queued", "published"]))
    )
    clips = result.scalars().all()
    return [
        {
            "id": c.id,
            "title": c.title,
            "publish_status": c.publish_status,
            "scheduled_at": c.scheduled_at.isoformat() if c.scheduled_at else None,
            "published_at": c.published_at.isoformat() if c.published_at else None,
            "youtube_short_id": c.youtube_short_id,
        }
        for c in clips
    ]
