"""API Routes — YouTube Publishing"""
from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Request, BackgroundTasks, Body
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from backend.models.database import get_db
from backend.models.models import Clip, VideoMetadata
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
    # Either provide the raw authorization `code` or the full redirect URL
    # that Google redirected to (e.g. "http://localhost:8080/?code=...&state=...").
    code: str | None = None
    redirect_url: str | None = None


# ─── NEW: Save AI-generated metadata ─────────────────────────────────────────

@router.get("/metadata/{video_id}")
async def get_metadata(video_id: str, db: AsyncSession = Depends(get_db)):
    """Fetch stored AI metadata for a video (used to auto-fill publish form)."""
    result = await db.execute(select(VideoMetadata).where(VideoMetadata.video_id == video_id))
    meta = result.scalar_one_or_none()
    if not meta:
        return {}  # Return empty dict — frontend treats this as "no metadata saved yet"
    return {
        "title": meta.title,
        "description": meta.description,
        "tags": meta.tags.split(",") if meta.tags else [],
        "hashtags": meta.hashtags.split(",") if meta.hashtags else [],
        "pinned_comment": meta.pinned_comment,
        "caption_path": meta.caption_path,
    }


@router.post("/metadata/{video_id}")

async def save_metadata(
    video_id: str,
    payload: dict = Body(...),
    db: AsyncSession = Depends(get_db),
):
    """Upsert AI-generated (or user-edited) metadata for a video."""
    result = await db.execute(select(VideoMetadata).where(VideoMetadata.video_id == video_id))
    existing = result.scalar_one_or_none()

    tags_str = (
        ",".join(payload.get("tags", []))
        if isinstance(payload.get("tags"), list)
        else payload.get("tags", "")
    )
    hashtags_str = (
        ",".join(payload.get("hashtags", []))
        if isinstance(payload.get("hashtags"), list)
        else payload.get("hashtags", "")
    )

    if existing:
        existing.title = payload.get("title", existing.title)
        existing.description = payload.get("description", existing.description)
        existing.tags = tags_str or existing.tags
        existing.hashtags = hashtags_str or existing.hashtags
        existing.pinned_comment = payload.get("pinned_comment", existing.pinned_comment)
        existing.caption_path = payload.get("caption_path", existing.caption_path)
    else:
        meta = VideoMetadata(
            video_id=video_id,
            title=payload.get("title", "Untitled"),
            description=payload.get("description", ""),
            tags=tags_str,
            hashtags=hashtags_str,
            pinned_comment=payload.get("pinned_comment"),
            caption_path=payload.get("caption_path"),
        )
        db.add(meta)

    await db.commit()
    return {"status": "saved", "video_id": video_id}


# ─── EXISTING ROUTES (unchanged) ──────────────────────────────────────────────

@router.post("/oauth-callback")
async def oauth_callback(body: OAuthCallbackRequest):
    """Exchange authorization code for credentials and save token."""
    from backend.services.publisher import exchange_code_for_token
    try:
        code = body.code
        if "code=" in code:
            from urllib.parse import urlparse, parse_qs
            parsed = urlparse(code)
            code = parse_qs(parsed.query).get("code", [code])[0]
        exchange_code_for_token(code)
        return {"status": "success", "message": "YouTube authorized successfully"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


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
            "redirect_uris": [settings.YOUTUBE_OAUTH_REDIRECT_URI],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    from google_auth_oauthlib.flow import Flow
    SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube"]
    flow = Flow.from_client_config(client_config, scopes=SCOPES)
    flow.redirect_uri = settings.YOUTUBE_OAUTH_REDIRECT_URI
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
            "redirect_uris": [settings.YOUTUBE_OAUTH_REDIRECT_URI],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    from google_auth_oauthlib.flow import Flow
    SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube"]
    flow = Flow.from_client_config(client_config, scopes=SCOPES)
    flow.redirect_uri = settings.YOUTUBE_OAUTH_REDIRECT_URI
    flow.fetch_token(code=code)
    creds = flow.credentials
    token_file = Path(settings.YOUTUBE_TOKEN_FILE)
    token_file.write_text(creds.to_json())
    print(f"[OAuth] YouTube token saved to {token_file}")
    # Redirect user back to frontend publish page
    frontend_origin = settings.CORS_ORIGINS[0] if settings.CORS_ORIGINS else "http://localhost:3000"
    return RedirectResponse(url=f"{frontend_origin}/publish?oauth=success")


@router.post("/oauth-callback")
async def oauth_callback_post(body: OAuthCallbackRequest):
    """
    Accept POSTed JSON containing either `code` or a full `redirect_url` (paste from browser).
    Exchanges the authorization code for tokens and saves them to `youtube_token.json`.
    """
    print(f"[OAuth] Received request body: code={body.code}, redirect_url={body.redirect_url}")
    
    # Extract code from either the code field or a full redirect URL
    code = None
    redirect_uri = settings.YOUTUBE_OAUTH_REDIRECT_URI
    redirect_uris_to_try = [redirect_uri]  # Will be expanded below
    
    if body.redirect_url:
        from urllib.parse import urlparse, parse_qs
        parsed = urlparse(body.redirect_url)
        qs = parse_qs(parsed.query)
        code = qs.get("code", [None])[0]
        
        # Build redirect_uri from the pasted URL, but try multiple formats
        # because Google might have registered it with or without trailing slash
        base_uri = f"{parsed.scheme}://{parsed.netloc}"
        path_uri = f"{parsed.scheme}://{parsed.netloc}{parsed.path}" if parsed.path and parsed.path != "/" else base_uri
        
        print(f"[OAuth] Detected pasted URL base: {base_uri}")
        print(f"[OAuth] Path from URL: {parsed.path}")
        
        # Try the path version first, then fall back to base
        redirect_uris_to_try = [path_uri, base_uri]
        redirect_uri = path_uri  # Default to use
        print(f"[OAuth] Will try redirect_uris in order: {redirect_uris_to_try}")
    elif body.code:
        code = body.code
        print(f"[OAuth] Using configured redirect_uri: {redirect_uri}")

    if not code:
        print(f"[OAuth] Error: code is None, redirect_url={body.redirect_url}")
        raise HTTPException(status_code=400, detail="Missing OAuth code or redirect_url in request body")

    if not settings.YOUTUBE_CLIENT_ID or not settings.YOUTUBE_CLIENT_SECRET:
        raise HTTPException(status_code=400, detail="YouTube API credentials not configured in .env")

    from google_auth_oauthlib.flow import Flow
    SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube"]
    
    # Try to exchange token with each redirect_uri variant
    last_error = None
    for attempt_redirect_uri in redirect_uris_to_try:
        try:
            client_config = {
                "web": {
                    "client_id": settings.YOUTUBE_CLIENT_ID,
                    "client_secret": settings.YOUTUBE_CLIENT_SECRET,
                    "redirect_uris": [attempt_redirect_uri],
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                }
            }
            flow = Flow.from_client_config(client_config, scopes=SCOPES)
            flow.redirect_uri = attempt_redirect_uri
            
            # Exchange code for token
            print(f"[OAuth] Attempting token exchange with redirect_uri: {attempt_redirect_uri}")
            flow.fetch_token(code=code)
            creds = flow.credentials
            token_file = Path(settings.YOUTUBE_TOKEN_FILE)
            token_file.write_text(creds.to_json())
            print(f"[OAuth] ✅ YouTube token saved successfully with redirect_uri: {attempt_redirect_uri}")
            return {"authenticated": True}
        except Exception as e:
            last_error = str(e)
            print(f"[OAuth] ⚠️ Failed with redirect_uri '{attempt_redirect_uri}': {last_error}")
            # Continue to next redirect_uri variant
    
    # All attempts failed
    print(f"[OAuth Error] Token exchange failed with all redirect_uri variants")
    raise HTTPException(
        status_code=400, 
        detail=f"OAuth token exchange failed: {last_error}. Ensure: (1) Code is fresh (not expired from retries), (2) Redirect URI in Google Cloud OAuth settings matches '{redirect_uris_to_try[0]}' or '{redirect_uris_to_try[-1] if len(redirect_uris_to_try) > 1 else 'configured'}'."
    )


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
