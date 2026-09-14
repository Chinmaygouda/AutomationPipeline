import logging
from backend.tasks.celery_app import celery_app
from backend.models.db_sync import update_clip_status_sync

logger = logging.getLogger(__name__)

from backend.tasks.retry_policy import DEFAULT_RETRY_KWARGS

@celery_app.task(
    bind=True,
    name="reframe_clip",
    **DEFAULT_RETRY_KWARGS,
)
def reframe_task(self, clip_id: str, layout_plan_dict: dict = None):
    """
    Calculates framing/cropping for the clip.
    Updates Clip.status to reframing.
    """
    import tempfile
    import os
    from pathlib import Path
    from backend.services.clip_cutter import cut_clip
    from backend.services.reframe_engine import reframe_to_vertical
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, Video, ArtifactType, ArtifactStatus
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync
    from backend.core.task_execution import check_and_claim_execution
    from celery.exceptions import Ignore

    logger.info(f"Reframing clip {clip_id}")
    update_clip_status_sync(clip_id, "reframing")
    
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
            video = session.query(Video).filter_by(id=clip.video_id).first()
            if not video:
                raise ValueError(f"Video {clip.video_id} not found")
                
            storage_key = video.local_path
            start = clip.start_time
            end = clip.end_time
            if clip.run_identity:
                parts = clip.run_identity.split("_")
                job_id = "_".join(parts[:-2]) if len(parts) > 2 else "unknown_job"
            else:
                job_id = "unknown_job"
                
            # Idempotency check
            idemp_key = f"{job_id}_{clip_id}_reframe"
            try:
                check_and_claim_execution(
                    task_id=self.request.id,
                    job_id=job_id,
                    clip_id=clip_id,
                    operation="reframe",
                    idempotency_key=idemp_key,
                    worker_id=self.request.hostname or "unknown"
                )
            except Ignore:
                # Execution is already handled or completed by another worker
                logger.info(f"Reframe task {self.request.id} for {clip_id} ignored due to idempotency.")
                return {"clip_id": clip_id, "reframed_storage_key": f"videos/{video.id}/clips/{clip_id}/reframed.mp4", "job_id": job_id, "video_id": video.id, "force_render": False}
            
        reframed_storage_key = f"videos/{video.id}/clips/{clip_id}/reframed.mp4"
        
        from backend.models.artifact_sync import check_artifact_exists_sync
        if not layout_plan_dict and check_artifact_exists_sync(reframed_storage_key):
            logger.info(f"Artifact {reframed_storage_key} already exists. Skipping reframe.")
            
            # Mark TaskExecution as completed
            from backend.models.database import SyncSessionLocal
            from backend.models.models import TaskExecution, TaskExecutionStatus
            with SyncSessionLocal() as session:
                tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
                if tx:
                    tx.status = TaskExecutionStatus.SUCCEEDED.value
                    from datetime import datetime, timezone
                    tx.completed_at = datetime.now(timezone.utc)
                    session.commit()
                    
            return {"clip_id": clip_id, "reframed_storage_key": reframed_storage_key, "job_id": job_id, "video_id": video.id, "force_render": False}
        
        with managed_download_sync(storage_key=storage_key) as temp_video_path:
            with managed_upload_sync(
                owner_type="clip",
                owner_id=clip_id,
                artifact_type=ArtifactType.RAW_CLIP,
                storage_key=reframed_storage_key,
                retention_policy="temporary",
                processing_version="v1"
            ) as reframed_path:
            
                fd, cut_path = tempfile.mkstemp(prefix=f"clipforge_reframe_cut_{clip_id}_")
                os.close(fd)
                
                try:
                    async def run_reframe():
                        await cut_clip(temp_video_path, cut_path, start, end)
                        
                        plan = None
                        if layout_plan_dict:
                            from backend.models.layout import LayoutPlan
                            plan = LayoutPlan(**layout_plan_dict)
                            
                        await reframe_to_vertical(cut_path, reframed_path, mode="crop", plan=plan)
                    
                    from backend.core.task_execution import execution_heartbeater
                    with execution_heartbeater(self.request.id, interval=60):
                        import asyncio
                        asyncio.run(run_reframe())
                finally:
                    if os.path.exists(cut_path):
                        os.remove(cut_path)
            
    except Ignore:
        raise
    except Exception as e:
        logger.error(f"Reframe failed for {clip_id}: {e}")
        update_clip_status_sync(clip_id, "failed", str(e))
        
        # Mark TaskExecution as failed
        from backend.models.database import SyncSessionLocal
        from backend.models.models import TaskExecution, TaskExecutionStatus
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.FAILED.value
                tx.failure_reason = str(e)
                session.commit()
                
        raise self.retry(exc=e, countdown=30)
        
    # Mark TaskExecution as completed
    from backend.models.database import SyncSessionLocal
    from backend.models.models import TaskExecution, TaskExecutionStatus
    with SyncSessionLocal() as session:
        tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
        if tx:
            tx.status = TaskExecutionStatus.SUCCEEDED.value
            from datetime import datetime, timezone
            tx.completed_at = datetime.now(timezone.utc)
            session.commit()
            
    return {"clip_id": clip_id, "reframed_storage_key": reframed_storage_key, "job_id": job_id, "video_id": video.id, "force_render": bool(layout_plan_dict)}


@celery_app.task(
    bind=True,
    name="render_clip",
    **DEFAULT_RETRY_KWARGS,
)
def render_task(self, result: dict):
    """
    Renders the clip video file.
    Updates Clip.status to rendering.
    """
    import asyncio
    import tempfile
    import os
    import shutil
    from backend.services.clip_cutter import burn_hook_title
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, ArtifactType, ArtifactStatus
    from backend.models.db_sync import update_clip_paths_sync
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync
    from backend.core.task_execution import check_and_claim_execution
    from celery.exceptions import Ignore

    clip_id = result.get("clip_id")
    job_id = result.get("job_id")
    video_id = result.get("video_id")
    reframed_storage_key = result.get("reframed_storage_key")
    force_render = result.get("force_render", False)
    
    logger.info(f"Rendering clip {clip_id}")
    update_clip_status_sync(clip_id, "rendering")
    
    final_storage_key = f"videos/{video_id}/clips/{clip_id}/final.mp4"
    
    # Idempotency check
    idemp_key = f"{job_id}_{clip_id}_render"
    try:
        check_and_claim_execution(
            task_id=self.request.id,
            job_id=job_id,
            clip_id=clip_id,
            operation="render",
            idempotency_key=idemp_key,
            worker_id=self.request.hostname or "unknown"
        )
    except Ignore:
        logger.info(f"Render task {self.request.id} for {clip_id} ignored due to idempotency.")
        result["final_storage_key"] = final_storage_key
        return result
        
    from backend.models.artifact_sync import check_artifact_exists_sync
    if not force_render and check_artifact_exists_sync(final_storage_key):
        logger.info(f"Artifact {final_storage_key} already exists. Skipping render.")
        result["final_storage_key"] = final_storage_key
        
        # Mark TaskExecution as completed
        from backend.models.database import SyncSessionLocal
        from backend.models.models import TaskExecution, TaskExecutionStatus
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.SUCCEEDED.value
                from datetime import datetime, timezone
                tx.completed_at = datetime.now(timezone.utc)
                session.commit()
                
        return result
        
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            title = clip.title
            
        with managed_download_sync(storage_key=reframed_storage_key) as temp_reframed_path:
            with managed_upload_sync(
                owner_type="clip",
                owner_id=clip_id,
                artifact_type=ArtifactType.FINAL_CLIP,
                storage_key=final_storage_key,
                retention_policy="persistent",
                processing_version="v1"
            ) as final_path:
                
                async def run_render():
                    if title:
                        await burn_hook_title(temp_reframed_path, final_path, title)
                    else:
                        shutil.copy2(temp_reframed_path, final_path)
                
                from backend.core.task_execution import execution_heartbeater
                with execution_heartbeater(self.request.id, interval=60):
                    asyncio.run(run_render())
                
        # We store the storage key in the output_path column of Clip
        update_clip_paths_sync(clip_id, final_storage_key)
        
        result["final_storage_key"] = final_storage_key
        
    except Ignore:
        raise
    except Exception as e:
        logger.error(f"Render failed for {clip_id}: {e}")
        update_clip_status_sync(clip_id, "failed", str(e))
        
        # Mark TaskExecution as failed
        from backend.models.database import SyncSessionLocal
        from backend.models.models import TaskExecution, TaskExecutionStatus
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.FAILED.value
                tx.failure_reason = str(e)
                session.commit()
                
        raise self.retry(exc=e, countdown=30)
        
    # Mark TaskExecution as completed
    from backend.models.database import SyncSessionLocal
    from backend.models.models import TaskExecution, TaskExecutionStatus
    with SyncSessionLocal() as session:
        tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
        if tx:
            tx.status = TaskExecutionStatus.SUCCEEDED.value
            from datetime import datetime, timezone
            tx.completed_at = datetime.now(timezone.utc)
            session.commit()
            
    return result


@celery_app.task(
    bind=True,
    name="validate_output",
    **DEFAULT_RETRY_KWARGS,
)
def output_validation_task(self, result: dict):
    """
    Validates the generated clip (size, format, etc.).
    Updates Clip.status to validating_output.
    """
    from backend.core.storage import storage_service
    from backend.services.output_validator import validate_video_output
    import tempfile
    import os
    from backend.models.artifact_sync import managed_download_sync

    clip_id = result.get("clip_id")
    final_storage_key = result.get("final_storage_key")
    
    logger.info(f"Validating output for clip {clip_id}")
    update_clip_status_sync(clip_id, "validating_output")
    
    try:
        if not final_storage_key:
            raise ValueError(f"No final_storage_key provided for clip {clip_id}")
            
        if not storage_service.exists(final_storage_key):
            raise FileNotFoundError(f"Output file missing in storage: {final_storage_key}")
            
        # We need to validate the file locally
        with managed_download_sync(final_storage_key) as temp_path:
            validate_video_output(
                video_path=temp_path,
                expected_width=1080,
                expected_height=1920,
                require_audio=True
            )
            
    except Exception as e:
        logger.error(f"Validation failed for {clip_id}: {e}")
        update_clip_status_sync(clip_id, "failed", str(e))
        raise self.retry(exc=e, countdown=30)
        
    return result


@celery_app.task(
    bind=True,
    name="publish_clip",
    **DEFAULT_RETRY_KWARGS,
)
def publish_task(self, result: dict):
    """
    Publishes the clip.
    Uses durable publishing idempotency using job_id + clip_id + publish_target + content_version.
    """
    import os
    import json
    from pathlib import Path
    from sqlalchemy.exc import IntegrityError
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, PublishRecord
    from backend.models.db_sync import update_clip_publish_sync
    from backend.services.publisher import upload_short, check_external_youtube_state
    from backend.core.config import settings
    import tempfile
    from backend.models.artifact_sync import retrieve_to_local_sync
    
    clip_id = result.get("clip_id")
    job_id = result.get("job_id")
    final_storage_key = result.get("final_storage_key")
    
    logger.info(f"Publishing clip {clip_id}")
    update_clip_status_sync(clip_id, "publishing")
    
    # 1. Generate deterministic idempotency key
    content_version = "v1"
    idemp_key = f"{job_id}_{clip_id}_youtube_{content_version}"
    
    yt_id = None
    
    try:
        with SyncSessionLocal() as session:
            # Check Clip existence and metadata
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
                
            title = clip.title
            description = clip.description or ""
            try:
                tags = json.loads(clip.tags or "[]")
            except Exception:
                tags = []
                
            # 2. Acquire Idempotency Lock using ON CONFLICT DO NOTHING
            from sqlalchemy.dialects.postgresql import insert
            
            stmt = insert(PublishRecord).values(
                idempotency_key=idemp_key,
                job_id=job_id,
                clip_id=clip_id,
                target="youtube",
                status="publishing"
            )
            stmt = stmt.on_conflict_do_nothing(index_elements=['idempotency_key'])
            session.execute(stmt)
            session.commit()
            
            record = session.query(PublishRecord).filter_by(idempotency_key=idemp_key).first()
            
            # If the record already indicates success, we skip
            if record and record.status == "completed" and record.external_id:
                logger.info(f"[Publish] Local DB says {idemp_key} already published: {record.external_id}")
                yt_id = record.external_id
                
            if not yt_id:
                # 3. Check External State (handles crash-after-upload scenario)
                logger.info(f"[Publish] Checking external YouTube state for {idemp_key}...")
                external_id = check_external_youtube_state(idemp_key)
                if external_id:
                    logger.info(f"[Publish] Recovered from external state: {external_id}")
                    yt_id = external_id
                    record.external_id = yt_id
                    record.status = "completed"
                    session.commit()
            
        if not yt_id:
            # 4. Perform Upload
            logger.info(f"[Publish] Uploading {idemp_key} to YouTube...")
            
            with managed_download_sync(storage_key=final_storage_key) as temp_final_path:
                pub_res = upload_short(
                    video_path=temp_final_path,
                    title=title,
                    description=description,
                    tags=tags,
                    idempotency_key=idemp_key
                )
                yt_id = pub_res.get("id")
            
            # Simulated Crash Hook for testing
            if os.getenv("CRASH_AFTER_UPLOAD") == "1":
                logger.error("[Publish] SIMULATING FATAL CRASH AFTER UPLOAD!")
                import sys
                sys.exit(1)  # hard crash
                
            # 5. Commit Success to DB
            with SyncSessionLocal() as session:
                record = session.query(PublishRecord).filter_by(idempotency_key=idemp_key).first()
                if record:
                    record.external_id = yt_id
                    record.status = "completed"
                    session.commit()
                    
        # Update Clip DB
        update_clip_publish_sync(clip_id, "published", yt_id)
        update_clip_status_sync(clip_id, "completed")
        
        result["status"] = "published"
        result["youtube_id"] = yt_id
        
    except Exception as e:
        logger.error(f"Publish failed for {clip_id}: {e}")
        update_clip_status_sync(clip_id, "failed", str(e))
        
        with SyncSessionLocal() as session:
            record = session.query(PublishRecord).filter_by(idempotency_key=idemp_key).first()
            if record and record.status == "publishing":
                record.status = "failed"
                session.commit()
                
        raise self.retry(exc=e, countdown=30)
        
    return result


@celery_app.task(
    bind=True,
    name="apply_sfx",
    **DEFAULT_RETRY_KWARGS,
)
def apply_sfx_task(self, clip_id: str, sfx_plan_dict: dict):
    """
    Applies an SFX plan to a clip and creates a new ClipVariant.
    """
    import asyncio
    import os
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, ClipVariant, ArtifactType, TaskExecution, TaskExecutionStatus, ArtifactRecord
    from backend.models.sfx import SFXPlan
    from backend.services.sfx_mixer import SFXMixer
    from backend.core.task_execution import check_and_claim_execution
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync
    from backend.services.storage.manager import ArtifactManager
    from celery.exceptions import Ignore
    from datetime import datetime, timezone
    import json
    import tempfile
    
    logger.info(f"Applying SFX to clip {clip_id}")
    
    plan = SFXPlan(**sfx_plan_dict)
    
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
                
            if clip.run_identity:
                parts = clip.run_identity.split("_")
                job_id = "_".join(parts[:-2]) if len(parts) > 2 else "unknown_job"
            else:
                job_id = "unknown_job"
                
            # Idempotency
            import hashlib
            plan_hash = hashlib.sha256(json.dumps(sfx_plan_dict, sort_keys=True).encode()).hexdigest()
            idemp_key = f"{clip_id}_sfx_{plan_hash}"
            
            try:
                check_and_claim_execution(
                    task_id=self.request.id,
                    job_id=job_id,
                    clip_id=clip_id,
                    operation="apply_sfx",
                    idempotency_key=idemp_key,
                    worker_id=self.request.hostname or "unknown"
                )
            except Ignore:
                logger.info(f"SFX task {self.request.id} ignored due to idempotency.")
                return {"clip_id": clip_id, "sfx_applied": True}
                
        # Generate output
        sfx_storage_key = f"videos/unknown/clips/{clip_id}/variants/sfx_{plan_hash}.mp4"
        
        # Download the input video locally
        with managed_download_sync(storage_key=clip.output_path) as input_path:
            with managed_upload_sync(
                owner_type="clip",
                owner_id=clip_id,
                artifact_type=ArtifactType.SFX_VARIANT,
                storage_key=sfx_storage_key,
                retention_policy="persistent",
                processing_version="v1"
            ) as temp_out:
            
                async def run_sfx():
                    am = ArtifactManager()
                    cmd = await SFXMixer.build_ffmpeg_command(
                        video_input_path=input_path,
                        sfx_plan=plan,
                        output_path=temp_out,
                        artifact_manager=am
                    )
                    import subprocess
                    process = await asyncio.create_subprocess_exec(
                        *cmd,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE
                    )
                    stdout, stderr = await process.communicate()
                    if process.returncode != 0:
                        raise RuntimeError(f"FFmpeg failed: {stderr.decode()}")
                        
                from backend.core.task_execution import execution_heartbeater
                with execution_heartbeater(self.request.id, interval=60):
                    asyncio.run(run_sfx())
                
        # Create ClipVariant in DB
        with SyncSessionLocal() as session:
            # Look up artifact_record created by managed_upload_sync
            ar = session.query(ArtifactRecord).filter_by(storage_key=sfx_storage_key).first()
            if not ar:
                raise ValueError("ArtifactRecord not found after managed_upload_sync")
                
            variant = ClipVariant(
                clip_id=clip_id,
                variant_type="sfx",
                artifact_id=ar.id,
                configuration_hash=plan_hash,
                status="completed",
                variant_metadata=plan.model_dump_json()
            )
            session.add(variant)
            session.commit()
            
        # Mark TaskExecution as completed
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.SUCCEEDED.value
                tx.completed_at = datetime.now(timezone.utc)
                session.commit()
                
        return {"clip_id": clip_id, "sfx_applied": True, "variant_hash": plan_hash}
        
    except Ignore:
        raise
    except Exception as e:
        logger.error(f"Apply SFX failed for {clip_id}: {e}")
        # Mark TaskExecution as failed
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.FAILED.value
                tx.failure_reason = str(e)
                session.commit()
        raise self.retry(exc=e, countdown=30)

@celery_app.task(
    bind=True,
    name="apply_broll",
    **DEFAULT_RETRY_KWARGS,
)
def apply_broll_task(self, clip_id: str, broll_plan_dict: dict):
    """
    Applies a B-roll plan to a clip and creates a new ClipVariant.
    """
    import asyncio
    import os
    import json
    import hashlib
    import subprocess
    from datetime import datetime, timezone
    
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, ClipVariant, ArtifactType, TaskExecution, TaskExecutionStatus, ArtifactRecord, Video
    from backend.models.broll import BrollPlan, DisplayMode
    from backend.models.layout import LayoutPlan, RegionModel, AudioPolicy, BackgroundPolicy, ScaleMode
    from backend.core.task_execution import check_and_claim_execution
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync
    from backend.services.layout_engine import LayoutEngine
    from celery.exceptions import Ignore
    
    logger.info(f"Applying B-roll to clip {clip_id}")
    
    plan = BrollPlan(**broll_plan_dict)
    
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
                
            if clip.run_identity:
                parts = clip.run_identity.split("_")
                job_id = "_".join(parts[:-2]) if len(parts) > 2 else "unknown_job"
            else:
                job_id = "unknown_job"
                
            # Idempotency
            plan_hash = hashlib.sha256(json.dumps(broll_plan_dict, sort_keys=True).encode()).hexdigest()
            idemp_key = f"{clip_id}_broll_{plan_hash}_{plan.planner_version}"
            
            try:
                check_and_claim_execution(
                    task_id=self.request.id,
                    job_id=job_id,
                    clip_id=clip_id,
                    operation="apply_broll",
                    idempotency_key=idemp_key,
                    worker_id=self.request.hostname or "unknown"
                )
            except Ignore:
                logger.info(f"Broll task {self.request.id} ignored due to idempotency.")
                return {"clip_id": clip_id, "broll_applied": True}
        
        # We need to download the base clip (the final vertical clip)
        base_storage_key = clip.output_path
        if not base_storage_key:
             raise ValueError("Clip does not have an output_path to apply B-roll onto")
             
        # Generate output
        broll_storage_key = f"videos/unknown/clips/{clip_id}/variants/broll_{plan_hash}.mp4"
        
        with managed_download_sync(storage_key=base_storage_key) as input_path:
            # Also download all B-roll assets
            asset_paths = []
            asset_storage_keys = []
            with SyncSessionLocal() as session:
                from backend.models.models import VisualAsset
                for placement in plan.placements:
                    asset = session.query(VisualAsset).filter_by(id=placement.asset_id).first()
                    if not asset:
                         raise ValueError(f"VisualAsset {placement.asset_id} not found")
                    record = session.query(ArtifactRecord).filter_by(id=asset.artifact_id).first()
                    if not record:
                         raise ValueError(f"ArtifactRecord for asset {asset.id} not found")
                    asset_storage_keys.append(record.storage_key)
            
            from contextlib import ExitStack
            with ExitStack() as stack:
                for key in asset_storage_keys:
                    local_asset_path = stack.enter_context(managed_download_sync(storage_key=key))
                    asset_paths.append(local_asset_path)
                
                with managed_upload_sync(
                    owner_type="clip",
                    owner_id=clip_id,
                    artifact_type=ArtifactType.BROLL_VARIANT,
                    storage_key=broll_storage_key,
                    retention_policy="persistent",
                    processing_version="v1"
                ) as temp_out:
                
                    def run_broll():
                        # Build layout plan
                        regions = []
                        # Base video
                        regions.append(RegionModel(
                            source_index=0,
                            x=0, y=0, w=1080, h=1920, # Assume standard vertical
                            scale_mode=ScaleMode.CONTAIN,
                            z_order=0
                        ))
                        
                        for i, placement in enumerate(plan.placements):
                            if placement.display_mode == DisplayMode.FULL_CUTAWAY:
                                x, y, w, h = 0, 0, 1080, 1920
                                scale_mode = ScaleMode.CROP
                            elif placement.display_mode == DisplayMode.PIP_BOTTOM:
                                w = placement.w or 600
                                h = placement.h or 600
                                x = placement.x or (1080 - w) // 2
                                y = placement.y or (1920 - h - 100)
                                scale_mode = ScaleMode.CROP
                            else:
                                x, y, w, h = 0, 0, 1080, 1920
                                scale_mode = ScaleMode.CONTAIN
                                
                            r = RegionModel(
                                source_index=i + 1,
                                start_time=placement.start_time,
                                end_time=placement.end_time,
                                fade_duration=placement.fade_duration,
                                z_order=i + 1,
                                x=x, y=y, w=w, h=h,
                                scale_mode=scale_mode
                            )
                            regions.append(r)
                            
                        layout_plan = LayoutPlan(
                            canvas_width=1080,
                            canvas_height=1920,
                            regions=regions,
                            background_policy=BackgroundPolicy.NONE,
                            audio_policy=AudioPolicy.PRIMARY_ONLY
                        )
                        
                        inputs = [input_path] + asset_paths
                        filtergraph = LayoutEngine.build_render_graph(layout_plan, inputs)
                        
                        cmd = ["ffmpeg", "-y"]
                        for inp in inputs:
                            cmd.extend(["-i", inp])
                        cmd.extend([
                            "-filter_complex", filtergraph,
                            "-map", "[outv]",
                            "-map", "0:a?", # Keep original audio
                            "-c:v", "libx264",
                            "-c:a", "aac",
                            "-f", "mp4",
                            temp_out
                        ])
                        
                        process = subprocess.run(
                            cmd,
                            capture_output=True
                        )
                        if process.returncode != 0:
                            raise RuntimeError(f"FFmpeg failed: {process.stderr.decode()}")
                            
                    from backend.core.task_execution import execution_heartbeater
                    with execution_heartbeater(self.request.id, interval=60):
                        run_broll()
        
        # Create ClipVariant in DB
        with SyncSessionLocal() as session:
            ar = session.query(ArtifactRecord).filter_by(storage_key=broll_storage_key).first()
            if not ar:
                raise ValueError("ArtifactRecord not found after managed_upload_sync")
                
            variant = ClipVariant(
                clip_id=clip_id,
                variant_type="broll",
                artifact_id=ar.id,
                configuration_hash=plan_hash,
                status="completed",
                variant_metadata=plan.model_dump_json()
            )
            session.add(variant)
            session.commit()
            
        # Mark TaskExecution as completed
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.SUCCEEDED.value
                tx.completed_at = datetime.now(timezone.utc)
                session.commit()
                
        return {"clip_id": clip_id, "broll_applied": True, "variant_hash": plan_hash}
        
    except Ignore:
        raise
    except Exception as e:
        logger.error(f"Apply B-roll failed for {clip_id}: {e}")
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter_by(id=self.request.id).first()
            if tx:
                tx.status = TaskExecutionStatus.FAILED.value
                tx.failure_reason = str(e)
                session.commit()
        raise self.retry(exc=e, countdown=30)
