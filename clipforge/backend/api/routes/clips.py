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


@router.get("/{clip_id}/retention")
async def get_clip_retention(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Phase 10: Generate and return Retention Heatmap data."""
    from backend.models.models import ClipRetention
    import json
    
    # 1. Check if we already have it in DB
    result = await db.execute(select(ClipRetention).where(ClipRetention.clip_id == clip_id))
    existing = result.scalar_one_or_none()
    if existing:
        return {
            "clip_id": clip_id,
            "overall_score": existing.overall_score,
            "risks": json.loads(existing.analysis_json)
        }
        
    # 2. If not, generate it
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip or not clip.output_path:
        raise HTTPException(status_code=404, detail="Clip or video file not found")
        
    from backend.services.virality_predictor import ViralityPredictor
    predictor = ViralityPredictor()
    
    # Run analysis (might block briefly, but FFprobe is usually fast)
    analysis = predictor.analyze_clip(clip.output_path)
    
    # 3. Store in DB
    risks_dict = [r.dict() for r in analysis.risks]
    new_record = ClipRetention(
        clip_id=clip_id,
        overall_score=analysis.overall_score,
        analysis_json=json.dumps(risks_dict)
    )
    db.add(new_record)
    await db.commit()
    
    return {
        "clip_id": clip_id,
        "overall_score": analysis.overall_score,
        "risks": risks_dict
    }


@router.post("/{clip_id}/autofix")
async def apply_autofix(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Phase 10: 1-Click Auto-Fix. Applies zoom interventions based on retention risks."""
    from backend.models.models import ClipRetention
    import json
    from celery import chain
    from backend.tasks.clip_tasks import reframe_task, render_task
    from backend.services.autofix_planner import AutoFixPlanner
    from backend.services.layout_engine import LayoutEngine
    from backend.models.retention import DropoffRisk
    
    # 1. Get clip and retention data
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
        
    ret_result = await db.execute(select(ClipRetention).where(ClipRetention.clip_id == clip_id))
    retention = ret_result.scalar_one_or_none()
    if not retention:
        raise HTTPException(status_code=400, detail="Retention analysis not found. Call /retention first.")
        
    risks = [DropoffRisk(**r) for r in json.loads(retention.analysis_json)]
    
    # 2. Get the base layout plan
    base_plan = LayoutEngine.create_vertical_plan(1080, 1920)
    # 3. Apply AutoFix
    planner = AutoFixPlanner()
    new_plan = planner.generate_plan(base_plan, risks)
    
    # 4. Trigger re-render pipeline
    chain(
        reframe_task.s(clip_id=clip_id, layout_plan_dict=new_plan.dict()),
        render_task.s()
    ).apply_async()
    
    # Mark clip as reframing
    clip.status = "reframing"
    await db.commit()
    
    return {"message": "Auto-fix applied. Re-rendering clip.", "clip_id": clip_id, "interventions": len(new_plan.regions[0].zoom_interventions)}


@router.get("/{clip_id}/sfx-plan")
async def get_clip_sfx_plan(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Phase 11: Generate and return an SFX Plan based on retention risks."""
    from backend.models.models import ClipRetention
    from backend.services.sfx_planner import SFXPlanner
    from backend.models.retention import DropoffRisk
    import json
    
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
        
    ret_result = await db.execute(select(ClipRetention).where(ClipRetention.clip_id == clip_id))
    retention = ret_result.scalar_one_or_none()
    if not retention:
        raise HTTPException(status_code=400, detail="Retention analysis not found. Call /retention first.")
        
    risks = [DropoffRisk(**r) for r in json.loads(retention.analysis_json)]
    
    # Generate SFX Plan
    planner = SFXPlanner()
    try:
        plan = await planner.generate_plan(clip_id=clip_id, db=db)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        
    return plan.model_dump()


@router.post("/{clip_id}/sfx-apply")
async def apply_sfx(clip_id: str, body: dict, db: AsyncSession = Depends(get_db)):
    """Phase 11: Applies an SFX Plan to a clip via Celery task."""
    from backend.tasks.clip_tasks import apply_sfx_task
    from backend.models.sfx import SFXPlan
    
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
        
    # Validate payload
    try:
        plan = SFXPlan(**body)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Invalid SFX plan: {e}")
        
    # Trigger SFX task
    task = apply_sfx_task.delay(clip_id=clip_id, sfx_plan_dict=plan.model_dump())
    
    return {"message": "SFX apply task started", "task_id": task.id, "clip_id": clip_id}


@router.get("/{clip_id}/broll-plan")
async def get_clip_broll_plan(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Phase 12: Generate and return a B-roll Plan based on transcript keywords."""
    from backend.services.broll_planner import BrollPlanner
    
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
        
    transcript = clip.transcript_segment or clip.description or ""
    
    # Generate B-roll Plan
    planner = BrollPlanner()
    try:
        plan = await planner.create_plan(
            db=db,
            clip_id=clip_id,
            transcript=[{"word": word, "start": i*1.5, "end": (i+1)*1.5} for i, word in enumerate(transcript.split())], # Mock transcript for testing
            clip_start_time=0.0,
            clip_end_time=float(clip.duration) if clip.duration else 10.0
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        
    return plan.model_dump()


@router.post("/{clip_id}/broll-apply")
async def apply_broll(clip_id: str, body: dict, db: AsyncSession = Depends(get_db)):
    """Phase 12: Applies a B-roll Plan to a clip via Celery task."""
    from backend.tasks.clip_tasks import apply_broll_task
    from backend.models.broll import BrollPlan
    
    clip_result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = clip_result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")
        
    # Validate payload
    try:
        plan = BrollPlan(**body)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Invalid B-roll plan: {e}")
        
    # Trigger B-roll task
    task = apply_broll_task.delay(clip_id=clip_id, broll_plan_dict=plan.model_dump())
    
    return {"message": "B-roll apply task started", "task_id": task.id, "clip_id": clip_id}


# ──── Phase 13: Hook & Voiceover Endpoints ────

@router.get("/{clip_id}/hook")
async def get_hook_plan(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Retrieve the stored HookPlan for a clip."""
    from backend.models.models import ClipHookPlan
    import json

    result = await db.execute(select(ClipHookPlan).where(ClipHookPlan.clip_id == clip_id))
    plan_record = result.scalar_one_or_none()
    if not plan_record:
        raise HTTPException(status_code=404, detail="Hook plan not found")
    return json.loads(plan_record.plan_json)


@router.post("/{clip_id}/hook/plan")
async def generate_hook_plan_endpoint(clip_id: str, db: AsyncSession = Depends(get_db)):
    """Trigger hook opportunity analysis for a clip."""
    from backend.tasks.hook_tasks import analyze_hook_opportunities_task

    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    task = analyze_hook_opportunities_task.delay(clip_id=clip_id)
    return {"message": "Hook opportunity analysis started", "task_id": task.id, "clip_id": clip_id}


@router.post("/{clip_id}/hook/apply")
async def apply_hook_plan_endpoint(clip_id: str, body: dict, db: AsyncSession = Depends(get_db)):
    """Apply a validated HookPlan to a clip (voiceover + kinetic zoom + audio mix)."""
    from backend.tasks.hook_tasks import apply_hook_task
    from backend.models.hook import HookPlan

    result = await db.execute(select(Clip).where(Clip.id == clip_id))
    clip = result.scalar_one_or_none()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found")

    try:
        plan = HookPlan(**body)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Invalid Hook plan: {e}")

    task = apply_hook_task.delay(clip_id=clip_id, hook_plan_dict=plan.model_dump())
    return {"message": "Hook apply task started", "task_id": task.id, "clip_id": clip_id}
