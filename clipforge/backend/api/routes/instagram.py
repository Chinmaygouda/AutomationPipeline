"""
API Routes — Instagram Publishing & SEO
========================================
Endpoints for managing Instagram Professional accounts, generating visual frame-aware
Instagram SEO copy, staging media via MediaBridge, and publishing Instagram Reels.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from backend.core.config import settings
from backend.core.crypto import encrypt_token
from backend.models.database import get_db
from backend.models.models import Clip, InstagramAccount, InstagramPost, InstagramPostStatus
from backend.services.instagram_publisher import (
    check_publishing_quota,
    execute_instagram_publish_flow,
    fetch_instagram_profile_and_insights,
    fetch_reel_insights,
    get_decrypted_access_token,
)
from backend.services.instagram_seo import generate_instagram_seo
from backend.services.media_bridge import generate_staging_url

logger = logging.getLogger(__name__)

router = APIRouter(tags=["instagram"])


# ── Request / Response Models ────────────────────────────────────────────────

class ConnectAccountRequest(BaseModel):
    ig_user_id: str = Field(..., description="Meta Instagram Business/Professional User ID")
    fb_page_id: str = Field(..., description="Linked Facebook Page ID")
    username: str = Field(..., description="Instagram @handle")
    access_token: str = Field(..., description="User access token or Page access token")
    account_name: Optional[str] = None
    profile_picture_url: Optional[str] = None
    is_test: bool = False


class InstagramAccountResponse(BaseModel):
    id: str
    ig_user_id: str
    fb_page_id: str
    username: str
    account_name: Optional[str]
    profile_picture_url: Optional[str]
    is_active: bool
    is_test: bool
    created_at: datetime
    publishing_settings: Optional[Dict[str, Any]] = None


class InstagramPublishingSettingsUpdate(BaseModel):
    publishing_settings: Optional[Dict[str, Any]] = Field(
        None,
        description="Key-value dictionary of Instagram publishing settings (e.g. default_share_to_feed, auto_publish_enabled, custom_hashtags, feed_visibility)"
    )

    class Config:
        extra = "allow"


class InstagramAccountSettingsResponse(BaseModel):
    status: str = "success"
    account_id: str
    publishing_settings: Optional[Dict[str, Any]] = None


class InstagramPublishRequest(BaseModel):
    account_id: str = Field(..., description="ID of connected InstagramAccount")
    caption: Optional[str] = Field(None, description="Optional custom caption. If omitted, generated via InstagramSEO.")
    share_to_feed: bool = Field(True, description="Whether to also share the Reel to the main profile feed")
    thumb_offset_ms: Optional[int] = Field(None, description="Optional video thumbnail offset in milliseconds")


class InstagramPublishResponse(BaseModel):
    status: str = "success"
    post_id: str
    clip_id: str
    ig_media_id: Optional[str] = None
    instagram_media_id: Optional[str] = None
    post_status: Optional[str] = None
    creation_id: Optional[str] = None
    permalink: Optional[str] = None
    published_at: Optional[str] = None
    error: Optional[str] = None


class InstagramPostInsightsResponse(BaseModel):
    post_id: str
    ig_media_id: str
    metrics: Dict[str, Any]


class InstagramPreviewSEOResponse(BaseModel):
    caption_hook: str
    dominant_action: str
    hashtags: List[str]
    micro_cta: str
    caption_body: str
    full_caption: str
    visual_mood: str
    is_ai_generated: bool
    fallback_reason: Optional[str] = None


# ── Account Management Endpoints ─────────────────────────────────────────────

@router.get("/accounts", response_model=List[InstagramAccountResponse])
async def list_instagram_accounts(db: AsyncSession = Depends(get_db)):
    """List all connected Instagram accounts."""
    stmt = (
        select(InstagramAccount)
        .where(InstagramAccount.is_active == True, InstagramAccount.is_test == False)
        .order_by(desc(InstagramAccount.created_at))
    )
    result = await db.execute(stmt)
    accounts = result.scalars().all()
    return accounts


@router.post("/accounts", response_model=InstagramAccountResponse, status_code=status.HTTP_201_CREATED)
@router.post("/accounts/connect", response_model=InstagramAccountResponse, status_code=status.HTTP_201_CREATED)
async def connect_instagram_account(
    req: ConnectAccountRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Connect or update an Instagram Professional account.
    Access token is encrypted at rest using Fernet before saving.
    Automatically enriches profile picture, real IG user ID, and live metrics from Meta Graph API.
    """
    # Auto-enrich profile details and live metrics from Meta Graph API
    enrich_data: Dict[str, Any] = {}
    try:
        enrich_data = await fetch_instagram_profile_and_insights(
            access_token=req.access_token,
            ig_user_id=req.ig_user_id,
            fb_page_id=req.fb_page_id,
        )
    except Exception as exc:
        logger.warning(f"[InstagramAPI] Auto-enrichment failed during connect: {exc}")

    effective_ig_id = req.ig_user_id
    if enrich_data.get("ig_user_id") and not str(enrich_data["ig_user_id"]).startswith("ig_") and not str(enrich_data["ig_user_id"]).startswith("unknown"):
        effective_ig_id = str(enrich_data["ig_user_id"])

    resolved_profile_pic = enrich_data.get("profile_picture_url") or req.profile_picture_url
    resolved_account_name = enrich_data.get("account_name") or req.account_name

    # Check if account already exists
    stmt = select(InstagramAccount).where(
        (InstagramAccount.ig_user_id == req.ig_user_id) | (InstagramAccount.ig_user_id == effective_ig_id)
    )
    result = await db.execute(stmt)
    existing = result.scalar_one_or_none()

    raw_enc = encrypt_token(req.access_token)
    encrypted_tok = raw_enc.decode("utf-8") if isinstance(raw_enc, bytes) else str(raw_enc)

    live_metrics = {
        "followers": enrich_data.get("followers_count", 0),
        "reach_30d": enrich_data.get("reach_30d", 0),
        "published_reels": enrich_data.get("media_count", 0),
        "sends": 0,
        "saves": 0,
        "last_fetched_at": datetime.now(timezone.utc).isoformat(),
    } if enrich_data else None

    if existing:
        existing.ig_user_id = effective_ig_id
        existing.fb_page_id = req.fb_page_id
        existing.username = req.username
        existing.account_name = resolved_account_name or existing.account_name
        existing.profile_picture_url = resolved_profile_pic or existing.profile_picture_url
        existing.encrypted_access_token = encrypted_tok
        existing.is_active = True
        existing.is_test = req.is_test
        if live_metrics:
            settings_dict = dict(existing.publishing_settings or {})
            settings_dict["live_metrics"] = live_metrics
            existing.publishing_settings = settings_dict
            flag_modified(existing, "publishing_settings")
        existing.updated_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(existing)
        logger.info(f"[InstagramAPI] Updated Instagram account @{existing.username} ({existing.ig_user_id})")
        return existing

    initial_settings = {"live_metrics": live_metrics} if live_metrics else None
    new_acc = InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id=effective_ig_id,
        fb_page_id=req.fb_page_id,
        username=req.username,
        account_name=resolved_account_name,
        profile_picture_url=resolved_profile_pic,
        encrypted_access_token=encrypted_tok,
        publishing_settings=initial_settings,
        is_active=True,
        is_test=req.is_test,
    )
    db.add(new_acc)
    await db.commit()
    await db.refresh(new_acc)
    logger.info(f"[InstagramAPI] Connected new Instagram account @{new_acc.username} ({new_acc.ig_user_id})")
    return new_acc


@router.post("/accounts/{account_id}/sync", response_model=InstagramAccountResponse)
async def sync_instagram_account(
    account_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Sync account details (profile picture, follower count, 28-day reach, media count)
    live from Meta Graph API.
    """
    stmt = select(InstagramAccount).where(InstagramAccount.id == str(account_id))
    res = await db.execute(stmt)
    account = res.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Instagram account not found")

    access_token = get_decrypted_access_token(account)
    enrich_data = await fetch_instagram_profile_and_insights(
        access_token=access_token,
        ig_user_id=account.ig_user_id,
        fb_page_id=account.fb_page_id,
    )

    if enrich_data.get("ig_user_id") and not str(enrich_data["ig_user_id"]).startswith("ig_") and not str(enrich_data["ig_user_id"]).startswith("unknown"):
        account.ig_user_id = str(enrich_data["ig_user_id"])
    if enrich_data.get("profile_picture_url"):
        account.profile_picture_url = enrich_data["profile_picture_url"]
    if enrich_data.get("account_name"):
        account.account_name = enrich_data["account_name"]

    current_settings = dict(account.publishing_settings or {})
    current_settings["live_metrics"] = {
        "followers": enrich_data.get("followers_count", 0),
        "reach_30d": enrich_data.get("reach_30d", 0),
        "published_reels": enrich_data.get("media_count", 0),
        "sends": 0,
        "saves": 0,
        "last_fetched_at": datetime.now(timezone.utc).isoformat(),
    }
    account.publishing_settings = current_settings
    flag_modified(account, "publishing_settings")
    account.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(account)

    logger.info(f"[InstagramAPI] Synced live stats & avatar for Instagram account @{account.username} ({account.id})")
    return account


@router.delete("/accounts/{account_id}")
async def disconnect_instagram_account(account_id: str, db: AsyncSession = Depends(get_db)):
    """Soft-disconnect an Instagram account."""
    stmt = select(InstagramAccount).where(InstagramAccount.id == account_id)
    result = await db.execute(stmt)
    account = result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Instagram account not found")

    account.is_active = False
    account.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return {"status": "ok", "message": f"Account @{account.username} disconnected"}


@router.patch("/accounts/{account_id}/settings", response_model=InstagramAccountSettingsResponse)
async def update_instagram_account_settings(
    account_id: str,
    req: InstagramPublishingSettingsUpdate,
    db: AsyncSession = Depends(get_db),
):
    """
    Update publishing settings for a connected Instagram account.
    Merges incoming settings with existing account settings and persists to the database.
    """
    stmt = select(InstagramAccount).where(InstagramAccount.id == str(account_id))
    result = await db.execute(stmt)
    account = result.scalar_one_or_none()

    if not account:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Instagram account '{account_id}' not found",
        )

    # Determine update dictionary: support both nested publishing_settings and direct top-level payload
    incoming_updates: Dict[str, Any] = {}
    if req.publishing_settings is not None:
        incoming_updates.update(dict(req.publishing_settings))

    # Support extra fields passed directly in top-level payload
    extra_fields = {k: v for k, v in req.model_dump(exclude_unset=True).items() if k != "publishing_settings"}
    incoming_updates.update(extra_fields)

    # Perform dictionary merge
    current_settings = dict(account.publishing_settings or {})
    current_settings.update(incoming_updates)

    account.publishing_settings = current_settings
    flag_modified(account, "publishing_settings")
    account.updated_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(account)

    logger.info(f"[InstagramAPI] Updated settings for Instagram account @{account.username} ({account.id})")

    return {
        "status": "success",
        "account_id": str(account.id),
        "publishing_settings": account.publishing_settings,
    }


# ── SEO Preview Endpoint ─────────────────────────────────────────────────────

@router.post("/preview-seo/{clip_id}", response_model=InstagramPreviewSEOResponse)
async def preview_instagram_seo(
    clip_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Generate visual frame-aware Instagram SEO (caption hook <125 chars, 3-tier hashtags, micro-CTA).
    Uses keyframe analysis on the rendered 9:16 vertical clip.
    """
    stmt = select(Clip).where(Clip.id == clip_id)
    result = await db.execute(stmt)
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    video_path = clip.output_path or ""
    thumbnail_path = clip.thumbnail_path or ""

    seo_data = await generate_instagram_seo(
        video_path=video_path,
        thumbnail_path=thumbnail_path,
        transcript=clip.description or "",
        game_name=getattr(clip, "game_name", None),
        return_meta=True,
    )

    micro_cta = seo_data.get("micro_cta", "")
    if not micro_cta and seo_data.get("caption_body"):
        parts = [p.strip() for p in seo_data["caption_body"].split("\n\n") if p.strip()]
        if len(parts) >= 2:
            micro_cta = parts[-1]

    return InstagramPreviewSEOResponse(
        caption_hook=seo_data.get("caption_hook", ""),
        dominant_action=seo_data.get("dominant_action", ""),
        hashtags=seo_data.get("hashtags", []),
        micro_cta=micro_cta,
        caption_body=seo_data.get("caption_body", ""),
        full_caption=seo_data.get("full_caption", ""),
        visual_mood=seo_data.get("visual_mood", "action_balanced"),
        is_ai_generated=seo_data.get("is_ai_generated", False),
        fallback_reason=seo_data.get("fallback_reason", None),
    )


# ── Publishing Endpoints ─────────────────────────────────────────────────────

@router.post("/publish/{clip_id}", response_model=InstagramPublishResponse, status_code=status.HTTP_202_ACCEPTED)
async def publish_clip_to_instagram(
    clip_id: str,
    req: InstagramPublishRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Publish a rendered 9:16 vertical clip to Instagram Reels:
    1. Validates clip and account.
    2. Staging URL created via MediaBridge.
    3. Caption auto-generated via InstagramSEO if not provided.
    4. Queues and executes Meta 2-step Reels publishing flow.
    """
    # 1. Fetch clip
    stmt = select(Clip).where(Clip.id == clip_id)
    result = await db.execute(stmt)
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    if not clip.output_path:
        raise HTTPException(status_code=400, detail="Clip does not have a rendered video output yet")

    # 2. Fetch account
    acc_stmt = select(InstagramAccount).where(InstagramAccount.id == req.account_id, InstagramAccount.is_active == True)
    acc_res = await db.execute(acc_stmt)
    account = acc_res.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Instagram account not found or inactive")

    # 3. Resolve MediaBridge Staging URL
    staging_url = generate_staging_url(clip.id, expires_in_minutes=60)

    # 4. Resolve Caption
    if req.caption and req.caption.strip():
        caption_text = req.caption.strip()
    else:
        seo_res = await generate_instagram_seo(
            video_path=clip.output_path or "",
            thumbnail_path=clip.thumbnail_path or "",
            transcript=clip.description or "",
        )
        caption_text = seo_res.get("full_caption", "")

    # 5. Create InstagramPost Record
    post = InstagramPost(
        id=str(uuid.uuid4()),
        clip_id=clip.id,
        account_id=account.id,
        status=InstagramPostStatus.QUEUED.value,
        caption=caption_text,
        share_to_feed=req.share_to_feed,
        media_bridge_url=staging_url,
    )
    db.add(post)
    await db.commit()
    await db.refresh(post)

    # 6. Execute publish flow asynchronously in background worker
    try:
        from backend.tasks.clip_tasks import publish_instagram_task
        task = publish_instagram_task.apply_async(kwargs={"post_id": post.id})
        logger.info(f"[InstagramAPI] Dispatched publish_instagram_task for post {post.id}, Celery task id: {getattr(task, 'id', None)}")
    except Exception as celery_err:
        logger.warning(f"[InstagramAPI] Celery dispatch unavailable ({celery_err}), launching background asyncio task")
        asyncio.create_task(execute_instagram_publish_flow(db, post.id))

    return {
        "status": "success",
        "post_id": post.id,
        "clip_id": clip.id,
        "post_status": "queued",
        "creation_id": None,
        "permalink": None,
        "published_at": None,
    }


@router.get("/posts")
async def list_instagram_posts(
    limit: int = 20,
    db: AsyncSession = Depends(get_db),
):
    """List recent Instagram publishing posts."""
    stmt = (
        select(InstagramPost)
        .where(
            (InstagramPost.permalink == None) | (~InstagramPost.permalink.contains("mock_"))
        )
        .order_by(desc(InstagramPost.created_at))
        .limit(limit)
    )
    res = await db.execute(stmt)
    posts = res.scalars().all()
    return posts


@router.post("/posts/clear")
async def clear_instagram_posts(
    clear_all: bool = False,
    db: AsyncSession = Depends(get_db),
):
    """
    Clears the Instagram post history/queue.
    If clear_all=False, deletes non-published (failed/error/cancelled) posts.
    If clear_all=True, deletes all post records.
    """
    stmt = select(InstagramPost)
    if not clear_all:
        stmt = stmt.where(InstagramPost.status != "published")
    res = await db.execute(stmt)
    posts = res.scalars().all()
    count = len(posts)
    for p in posts:
        await db.delete(p)
    await db.commit()
    return {"status": "success", "deleted_posts": count}


@router.get("/posts/{post_id}")
async def get_instagram_post_status(post_id: str, db: AsyncSession = Depends(get_db)):
    """Get the current status of an Instagram post."""
    stmt = select(InstagramPost).where(InstagramPost.id == post_id)
    res = await db.execute(stmt)
    post = res.scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=404, detail="InstagramPost not found")
    return post


@router.get("/posts/{post_id}/insights", response_model=InstagramPostInsightsResponse)
async def get_instagram_post_insights(
    post_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    Retrieve organic reach and interaction insights for a published Instagram Reel.
    """
    stmt = select(InstagramPost).where(InstagramPost.id == post_id)
    res = await db.execute(stmt)
    post = res.scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=404, detail="InstagramPost not found")
    if not post.instagram_media_id:
        raise HTTPException(status_code=400, detail="InstagramPost has not been published yet or is missing instagram_media_id")

    acc_stmt = select(InstagramAccount).where(InstagramAccount.id == post.account_id)
    acc_res = await db.execute(acc_stmt)
    account = acc_res.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Linked InstagramAccount not found")

    access_token = get_decrypted_access_token(account)
    metrics = await fetch_reel_insights(post.instagram_media_id, access_token)
    return {
        "post_id": post.id,
        "ig_media_id": post.instagram_media_id,
        "metrics": metrics,
    }


# ── Webhook Endpoints ────────────────────────────────────────────────────────

@router.get("/webhooks")
async def verify_instagram_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
):
    """
    Meta Webhooks handshake verification endpoint.
    Responds with hub.challenge when hub.mode == 'subscribe' and token matches.
    """
    expected_token = (
        getattr(settings, "INSTAGRAM_WEBHOOK_VERIFY_TOKEN", "")
        or getattr(settings, "META_WEBHOOK_VERIFY_TOKEN", "")
        or "clipforge_ig_webhook_verify_token"
    )
    if hub_mode == "subscribe" and hub_verify_token == expected_token and hub_challenge:
        return Response(content=str(hub_challenge), media_type="text/plain", status_code=200)
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verification token mismatch")


@router.post("/webhooks")
async def receive_instagram_webhook(
    request: Request,
    x_hub_signature_256: Optional[str] = Header(None, alias="X-Hub-Signature-256"),
):
    """
    Meta Webhooks event listener with HMAC-SHA256 signature verification.
    """
    body = await request.body()
    meta_app_secret = getattr(settings, "META_APP_SECRET", "")
    if meta_app_secret:
        if not x_hub_signature_256:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Missing X-Hub-Signature-256 header")
        expected_sig = "sha256=" + hmac.new(meta_app_secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(x_hub_signature_256, expected_sig):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid signature")
    logger.info(f"[InstagramWebhook] Received webhook event: {len(body)} bytes")
    return Response(content="EVENT_RECEIVED", media_type="text/plain", status_code=200)
