"""API Routes — Clips management"""
from datetime import datetime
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


class RestyleRequest(BaseModel):
    caption_style: str


@router.get("/")
async def list_clips(
    video_id: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    db: AsyncSession = Depends(get_db)
):
    """List generated clips, optionally filtered by video and date range.
    JOINs with the Video table to include source_title and source_url.
    """
    try:
        query = (
            select(Clip, Video.title.label("source_title"), Video.youtube_url.label("source_url"))
            .outerjoin(Video, Clip.video_id == Video.id)
            .order_by(desc(Clip.created_at))
        )
        if video_id:
            query = query.where(Clip.video_id == video_id)

        if from_date:
            try:
                start = datetime.fromisoformat(from_date)
                query = query.where(Clip.created_at >= start)
            except ValueError:
                raise HTTPException(status_code=400, detail="from_date must be ISO format YYYY-MM-DD or full timestamp")

        if to_date:
            try:
                end = datetime.fromisoformat(to_date)
                query = query.where(Clip.created_at <= end)
            except ValueError:
                raise HTTPException(status_code=400, detail="to_date must be ISO format YYYY-MM-DD or full timestamp")

        result = await db.execute(query.limit(100))
        clips = result.scalars().all()
        
        # Get source video info for each clip
        response = []
        for clip in clips:
            try:
                # Fetch video info separately
                video_result = await db.execute(select(Video).where(Video.id == clip.video_id))
                video = video_result.scalar_one_or_none()
                
                # Handle datetime and other fields safely
                item = {
                    "id": clip.id,
                    "video_id": clip.video_id,
                    "title": clip.title or "Untitled",
                    "description": clip.description,
                    "duration": float(clip.duration) if clip.duration else 0,
                    "score": float(clip.score) if clip.score else 0,
                    "start_time": float(clip.start_time) if clip.start_time else 0,
                    "end_time": float(clip.end_time) if clip.end_time else 0,
                    "thumbnail_path": clip.thumbnail_path,
                    "output_path": clip.output_path,
                    "publish_status": clip.publish_status or "draft",
                    "youtube_short_id": clip.youtube_short_id,
                    "created_at": clip.created_at.isoformat() if clip.created_at else None,
                    # ── source video info ──────────────────────────────────────
                    "source_title": video.title if video else None,
                    "source_url": video.youtube_url if video else None,
                    # ── caption info ───────────────────────────────────────────
                    "caption": clip.caption,
                }
                response.append(item)
            except Exception as e:
                print(f"Error processing clip {clip.id}: {e}")
                continue
        
        return response
    except Exception as e:
        print(f"Error in list_clips: {e}")
        raise HTTPException(status_code=500, detail=f"Error listing clips: {str(e)}")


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


# ── Restyle Endpoint ────────────────────────────────────────────────────────

@router.post("/{clip_id}/restyle")
async def restyle_clip(clip_id: str, body: RestyleRequest, db: AsyncSession = Depends(get_db)):
    """
    Re-burn captions onto a clip using a new style preset.
    Re-generates the ASS subtitle file from the stored transcript segments
    and produces a new final.mp4 in the same output directory.
    """
    import json as _json
    import asyncio
    import sqlite3
    from backend.core.config import settings

    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    if not clip.output_path or not Path(clip.output_path).exists():
        raise HTTPException(status_code=400, detail="Clip video file not found on disk")

    style = body.caption_style.strip().lower()
    if style not in {"modern_pop", "dynamic", "hormozi", "tiktok", "minimal", "impact", "none"}:
        raise HTTPException(status_code=400, detail=f"Unknown caption style: {style}")

    output_path = Path(clip.output_path)
    clip_dir = output_path.parent

    # ── Build segments from stored transcript text ────────────────────────────
    raw_text = clip.transcript_segment or ""
    # Try to parse as JSON list (some pipelines store as JSON)
    try:
        segs = _json.loads(raw_text)
        if not isinstance(segs, list):
            raise ValueError("not a list")
    except Exception:
        # Fallback: treat entire text as a single segment
        duration = float(clip.end_time - clip.start_time) if clip.end_time and clip.start_time else 10.0
        segs = [{"start": 0.0, "end": duration, "text": raw_text, "words": []}]

    if style == "none" or not segs:
        return {"message": "No captions — style set to none; no re-render performed"}

    try:
        from backend.services.clip_cutter import generate_ass, burn_captions, extract_thumbnail

        # Generate new ASS file
        ass_file = clip_dir / "captions_restyled.ass"
        generate_ass(segs, ass_file, style_mode=style)

        # Re-burn onto existing final.mp4 → produce restyled.mp4
        restyled_path = clip_dir / "final_restyled.mp4"
        await burn_captions(
            input_path=output_path,
            output_path=restyled_path,
            srt_path=ass_file,
            use_ass=True,
        )

        # Atomically replace final.mp4
        restyled_path.replace(output_path)
        ass_file.unlink(missing_ok=True)

        # Re-generate thumbnail
        thumb_path = Path(clip.thumbnail_path) if clip.thumbnail_path else clip_dir / "thumbnail.jpg"
        await extract_thumbnail(output_path, thumb_path, time=1.0)

        return {"message": f"Clip restyled to '{style}' successfully", "clip_id": clip_id}

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Restyle failed: {e}")


# ── Feature 1: Metadata Review Routes ───────────────────────────────────────

class MetadataUpdateRequest(BaseModel):
    title: str | None = None
    description: str | None = None
    tags: list[str] | None = None
    pinned_comment: str | None = None
    privacy: str | None = None
    made_for_kids: bool | None = None
    category: str | None = None


@router.get("/{clip_id}/metadata")
async def get_clip_metadata_route(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Get full metadata for a clip to populate the review UI."""
    import json
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    tags = []
    if clip.tags:
        try:
            tags = json.loads(clip.tags)
        except Exception:
            tags = [t.strip() for t in clip.tags.split(",") if t.strip()]
    return {
        "id": clip.id,
        "title": clip.title,
        "description": clip.description or "",
        "tags": tags,
        "pinned_comment": clip.pinned_comment or "",
        "srt_path": clip.srt_path,
        "metadata_status": clip.metadata_status,
        "privacy": clip.privacy,
        "made_for_kids": clip.made_for_kids,
        "category": clip.category,
        "publish_status": clip.publish_status,
        "youtube_short_id": clip.youtube_short_id,
        "analytics": {
            "views": clip.analytics_views,
            "likes": clip.analytics_likes,
            "comments": clip.analytics_comments,
            "engagement_rate": clip.analytics_engagement_rate,
            "view_score": clip.analytics_view_score,
            "check_count": clip.analytics_check_count,
            "optimization_attempts": clip.optimization_attempts,
        },
    }


@router.patch("/{clip_id}/metadata")
async def update_clip_metadata(
    clip_id: str, body: MetadataUpdateRequest, db: AsyncSession = Depends(get_db)
):
    """Update clip metadata from the review UI before publishing."""
    import json
    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    if body.title is not None:
        clip.title = body.title[:60]
    if body.description is not None:
        clip.description = body.description
    if body.tags is not None:
        clip.tags = json.dumps([t.lstrip("#") for t in body.tags[:20]])
    if body.pinned_comment is not None:
        clip.pinned_comment = body.pinned_comment[:100]
    if body.privacy is not None:
        clip.privacy = body.privacy
    if body.made_for_kids is not None:
        clip.made_for_kids = body.made_for_kids
    if body.category is not None:
        clip.category = body.category
    await db.commit()
    return {"message": "Metadata updated"}


@router.post("/{clip_id}/publish")
async def publish_clip(clip_id: str, db: AsyncSession = Depends(get_db)):
    """
    Upload clip to YouTube with the reviewed metadata.
    Triggered when user clicks 'Publish' in the review UI.
    """
    import json
    from datetime import datetime
    from backend.services.publisher import upload_short
    from backend.services.auto_optimizer import post_pinned_comment

    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
    if not clip.output_path or not Path(clip.output_path).exists():
        raise HTTPException(status_code=400, detail="Clip file not found on disk")
    if clip.publish_status == "published":
        return {"message": "Already published", "youtube_short_id": clip.youtube_short_id}

    tags = []
    if clip.tags:
        try:
            tags = json.loads(clip.tags)
        except Exception:
            tags = [t.strip() for t in clip.tags.split(",") if t.strip()]

    try:
        result_yt = upload_short(
            video_path=Path(clip.output_path),
            title=clip.title or "My Short",
            description=clip.description or "",
            tags=tags,
            thumbnail_path=Path(clip.thumbnail_path) if clip.thumbnail_path else None,
            privacy=clip.privacy or "public",
            made_for_kids=clip.made_for_kids or False,
            category=clip.category or "22",
        )
        youtube_short_id = result_yt["id"]

        # Post pinned comment if set
        if clip.pinned_comment:
            try:
                post_pinned_comment(youtube_short_id, clip.pinned_comment)
            except Exception as ce:
                print(f"[Publish] Pinned comment failed: {ce}")

        clip.publish_status = "published"
        clip.youtube_short_id = youtube_short_id
        clip.published_at = datetime.utcnow()
        clip.metadata_status = "approved"
        await db.commit()

        return {
            "message": "Published successfully",
            "youtube_short_id": youtube_short_id,
            "url": result_yt["url"],
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"YouTube upload failed: {e}")

