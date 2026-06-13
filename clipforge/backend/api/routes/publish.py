"""API Routes — YouTube Publishing"""
from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from backend.models.database import get_db
from backend.models.models import Clip
from backend.core.config import settings

router = APIRouter(prefix="/api/publish", tags=["publish"])


class PublishRequest(BaseModel):
    clip_id: str
    title: str | None = None
    description: str | None = None
    privacy: str = "public"
    scheduled_at: str | None = None
    made_for_kids: bool = False
    age_restricted: bool = False
    tags: str | None = None
    category: str = "22"
    license: str = "youtube"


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


@router.get("/channel-info")
async def channel_info():
    """Get authenticated user's YouTube channel details."""
    from backend.services.publisher import get_channel_info
    try:
        return get_channel_info()
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/oauth-url")
async def get_oauth_url_route():
    """Generate OAuth URL pointing to the backend callback so no local server is needed."""
    if not settings.YOUTUBE_CLIENT_ID or not settings.YOUTUBE_CLIENT_SECRET:
        raise HTTPException(status_code=400, detail="YouTube API credentials not configured in .env")
    client_config = {
        "web": {
            "client_id": settings.YOUTUBE_CLIENT_ID,
            "client_secret": settings.YOUTUBE_CLIENT_SECRET,
            "redirect_uris": [f"http://localhost:8000/api/publish/oauth-callback"],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    from google_auth_oauthlib.flow import Flow
    SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube"]
    flow = Flow.from_client_config(client_config, scopes=SCOPES)
    flow.redirect_uri = "http://localhost:8000/api/publish/oauth-callback"
    auth_url, _ = flow.authorization_url(prompt="consent", access_type="offline")
    return {"url": auth_url}


@router.get("/oauth-callback")
async def oauth_callback(request: Request):
    """
    Handle Google OAuth redirect. Exchanges code for credentials,
    saves youtube_token.json, then redirects to frontend dashboard.
    """
    code = request.query_params.get("code")
    if not code:
        raise HTTPException(status_code=400, detail="Missing OAuth code in callback")

    if not settings.YOUTUBE_CLIENT_ID or not settings.YOUTUBE_CLIENT_SECRET:
        raise HTTPException(status_code=400, detail="YouTube API credentials not configured in .env")

    client_config = {
        "web": {
            "client_id": settings.YOUTUBE_CLIENT_ID,
            "client_secret": settings.YOUTUBE_CLIENT_SECRET,
            "redirect_uris": ["http://localhost:8000/api/publish/oauth-callback"],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    from google_auth_oauthlib.flow import Flow
    SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube"]
    flow = Flow.from_client_config(client_config, scopes=SCOPES)
    flow.redirect_uri = "http://localhost:8000/api/publish/oauth-callback"
    flow.fetch_token(code=code)
    creds = flow.credentials
    token_file = Path(settings.YOUTUBE_TOKEN_FILE)
    token_file.write_text(creds.to_json())
    print(f"[OAuth] YouTube token saved to {token_file}")
    # Redirect user back to frontend settings page
    frontend_origin = settings.CORS_ORIGINS[0] if settings.CORS_ORIGINS else "http://localhost:3000"
    return RedirectResponse(url=f"{frontend_origin}/settings?oauth=success")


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
        # Save attributes to DB record
        clip.privacy = body.privacy
        clip.made_for_kids = body.made_for_kids
        clip.age_restricted = body.age_restricted
        clip.tags = body.tags
        clip.category = body.category
        clip.license = body.license
        if body.title:
            clip.title = body.title
        if body.description:
            clip.description = body.description

        tags_list = [t.strip() for t in body.tags.split(",") if t.strip()] if body.tags else []

        publish_result = upload_short(
            video_path=Path(clip.output_path),
            title=body.title or clip.title,
            description=body.description or clip.transcript_segment or "",
            thumbnail_path=Path(clip.thumbnail_path) if clip.thumbnail_path else None,
            privacy=body.privacy,
            made_for_kids=body.made_for_kids,
            category=body.category,
            license_type=body.license,
            tags=tags_list,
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
    clip.privacy = body.privacy
    clip.made_for_kids = body.made_for_kids
    clip.age_restricted = body.age_restricted
    clip.tags = body.tags
    clip.category = body.category
    clip.license = body.license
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
