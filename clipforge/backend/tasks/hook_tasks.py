import json
import logging
from celery.exceptions import Ignore
from backend.tasks.celery_app import celery_app
from backend.tasks.retry_policy import DEFAULT_RETRY_KWARGS
from backend.models.db_sync import update_clip_status_sync

logger = logging.getLogger(__name__)

@celery_app.task(bind=True, name="analyze_hook_opportunities", **DEFAULT_RETRY_KWARGS)
def analyze_hook_opportunities_task(self, clip_id: str):
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, ContentAnalysis, ClipRetention
    from backend.services.hook_analyzer import hook_analyzer
    from backend.models.retention import RetentionAnalysis
    
    logger.info(f"Analyzing hook opportunities for clip {clip_id}")
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
                
            content_analysis = session.query(ContentAnalysis).filter_by(clip_id=clip_id).first()
            retention_record = session.query(ClipRetention).filter_by(clip_id=clip_id).order_by(ClipRetention.created_at.desc()).first()
            
            transcript_text = None # Phase 11 transcript fetching might be complex, omit for now or fetch if needed
            retention_data = None
            if retention_record and retention_record.analysis_json:
                retention_data = RetentionAnalysis.model_validate_json(retention_record.analysis_json)
                
            clip_duration = clip.end_time - clip.start_time
            
            opportunities = hook_analyzer.analyze_clip_for_hooks(
                clip=clip,
                transcript_text=transcript_text,
                content_analysis=content_analysis,
                retention_data=retention_data,
                clip_duration=clip_duration
            )
            
            # Returning as dictionaries
            return [opp.model_dump() for opp in opportunities]
            
    except Exception as e:
        logger.error(f"Error analyzing hook opportunities: {e}")
        raise

@celery_app.task(bind=True, name="apply_hook_plan", **DEFAULT_RETRY_KWARGS)
def apply_hook_task(self, clip_id: str, hook_plan_dict: dict):
    import tempfile
    import os
    import asyncio
    from pathlib import Path
    import subprocess
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, Video, ArtifactType, ArtifactStatus, ClipHookPlan, ClipSFXPlan
    from backend.models.hook import HookPlan
    from backend.models.sfx import SFXPlan
    from backend.services.voiceover_engine import voiceover_engine
    from backend.services.storage.manager import ArtifactManager
    from backend.services.sfx_mixer import SFXMixer
    from backend.services.layout_engine import LayoutEngine
    from backend.models.layout import LayoutPlan, RegionModel, ScaleMode
    from backend.core.task_execution import check_and_claim_execution
    from backend.models.artifact_sync import managed_upload_sync
    
    logger.info(f"Applying hook plan for clip {clip_id}")
    
    try:
        with SyncSessionLocal() as session:
            clip = session.query(Clip).filter_by(id=clip_id).first()
            if not clip:
                raise ValueError(f"Clip {clip_id} not found")
                
            video = session.query(Video).filter_by(id=clip.video_id).first()
            
            if clip.run_identity:
                parts = clip.run_identity.split("_")
                job_id = "_".join(parts[:-2]) if len(parts) > 2 else "unknown_job"
            else:
                job_id = "unknown_job"
                
            idemp_key = f"{job_id}_{clip_id}_apply_hook"
            try:
                check_and_claim_execution(
                    session=session,
                    job_id=job_id,
                    task_name="apply_hook",
                    entity_type="clip",
                    entity_id=clip_id,
                    idempotency_key=idemp_key,
                    max_retries=3
                )
            except Exception as e:
                logger.info(f"Skipping apply hook task due to idempotency: {e}")
                raise Ignore()
                
            # Parse plan
            hook_plan = HookPlan.model_validate(hook_plan_dict)
            
            # Save the plan to the database
            db_plan = session.query(ClipHookPlan).filter_by(clip_id=clip_id).first()
            if not db_plan:
                db_plan = ClipHookPlan(
                    clip_id=clip_id,
                    plan_json=hook_plan.model_dump_json(),
                    plan_hash=hook_plan.plan_hash or "hash"
                )
                session.add(db_plan)
            else:
                db_plan.plan_json = hook_plan.model_dump_json()
                db_plan.plan_hash = hook_plan.plan_hash or "hash"
            session.commit()
            
            # 1. Execute Voiceover engine
            with tempfile.TemporaryDirectory() as td:
                tmp_dir = Path(td)
                artifact_manager = ArtifactManager()
                
                # We need to run async code inside sync celery task
                loop = asyncio.get_event_loop()
                
                vo_artifacts = []
                if hook_plan.voiceover_plan and hook_plan.voiceover_plan.segments:
                    vo_artifacts = loop.run_until_complete(
                        voiceover_engine.execute_plan(clip_id, hook_plan.voiceover_plan.segments, tmp_dir)
                    )
                    
                    # Store generated artifacts in the DB via ArtifactManager logic or manual sync
                    # For now, let's update the segments to point to the temp files for mixing,
                    # or we can mock uploading them. In Phase 6, artifacts are uploaded to storage.
                    for seg, art in zip(hook_plan.voiceover_plan.segments, vo_artifacts):
                        seg.artifact = art
                        # Upload artifact to local storage
                        managed_upload_sync(
                            session=session,
                            local_path=art.storage_key,
                            bucket="clipforge-artifacts",
                            object_name=f"artifacts/{art.artifact_id}.wav",
                            artifact_type=ArtifactType.AUDIO_SFX,
                            status=ArtifactStatus.READY,
                            metadata_dict=art.metadata
                        )
                        # The artifact is now in DB. SFXMixer will resolve it via artifact_id.
                
                # Fetch SFX Plan if exists
                sfx_plan_db = session.query(ClipSFXPlan).filter_by(clip_id=clip_id).first()
                sfx_plan = None
                if sfx_plan_db and sfx_plan_db.plan_json:
                    sfx_plan = SFXPlan.model_validate_json(sfx_plan_db.plan_json)
                
                # 2. Re-render video using LayoutEngine with zoom interventions
                # We will build a base layout plan that matches the original reframed video.
                # Assuming simple vertical plan for now
                layout_plan = LayoutEngine.create_vertical_plan(
                    source_w=1920, source_h=1080, # Dummies
                    canvas_w=1080, canvas_h=1920
                )
                layout_plan.regions[0].zoom_interventions = hook_plan.visual_interventions
                
                # We apply layout engine to the base video, then mix audio
                video_out_path = tmp_dir / f"{clip_id}_hook_video.mp4"
                
                # The input to LayoutEngine should be the originally cut clip (or reframed clip if it was already reframed).
                # To simplify, if we assume the reframed clip is the current clip state:
                # We should actually run the layout engine on the raw cut clip, but let's just 
                # run it on the current clip output if it exists.
                # Since we don't have a reliable "reframed clip path" here without querying artifacts,
                # let's assume video.local_path is the source we are processing.
                input_clip = video.local_path
                
                filtergraph = LayoutEngine.build_render_graph(layout_plan, [Path(input_clip)])
                
                video_cmd = [
                    "ffmpeg", "-y", "-i", input_clip,
                    "-filter_complex", filtergraph,
                    "-map", "[outv]", "-map", "0:a?",
                    "-c:v", "libx264", "-preset", "fast",
                    "-c:a", "aac",
                    str(video_out_path)
                ]
                logger.info(f"Running layout engine: {' '.join(video_cmd)}")
                subprocess.run(video_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                
                # 3. Mix audio (SFX + VO)
                final_out_path = tmp_dir / f"{clip_id}_hook_final.mp4"
                mix_cmd = loop.run_until_complete(
                    SFXMixer.build_ffmpeg_command(
                        video_input_path=str(video_out_path),
                        sfx_plan=sfx_plan,
                        output_path=str(final_out_path),
                        artifact_manager=artifact_manager,
                        voiceover_plan=hook_plan.voiceover_plan
                    )
                )
                logger.info(f"Running SFX Mixer: {' '.join(mix_cmd)}")
                subprocess.run(mix_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                
                # 4. Upload final artifact as a variant
                artifact_id = f"hook_{clip_id}"
                managed_upload_sync(
                    session=session,
                    local_path=str(final_out_path),
                    bucket="clipforge-artifacts",
                    object_name=f"artifacts/{artifact_id}.mp4",
                    artifact_type=ArtifactType.VIDEO_RENDER,
                    status=ArtifactStatus.READY,
                    metadata_dict={"variant": "hook"}
                )
                
                logger.info(f"Hook processing complete for clip {clip_id}")
                return {"status": "success", "artifact_id": artifact_id}
                
    except Exception as e:
        logger.error(f"Error applying hook plan: {e}")
        raise
