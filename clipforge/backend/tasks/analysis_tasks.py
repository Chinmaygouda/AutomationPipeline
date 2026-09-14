import logging
from backend.tasks.celery_app import celery_app
from backend.models.db_sync import update_job_sync

logger = logging.getLogger(__name__)

from backend.tasks.retry_policy import DEFAULT_RETRY_KWARGS

@celery_app.task(
    bind=True,
    name="candidate_generation",
    **DEFAULT_RETRY_KWARGS,
)
def candidate_generation_task(self, chord_results):
    """
    Combines transcription and scene detection to generate clip candidates.
    Saves candidates to an artifact and returns artifact path.
    """
    import json
    import hashlib
    import tempfile
    from pathlib import Path
    from backend.services.clip_scorer import build_candidate_windows
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Video, ArtifactType, ArtifactStatus
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync

    video_id = None
    job_id = None
    for res in chord_results:
        if isinstance(res, dict) and "video_id" in res:
            video_id = res["video_id"]
            job_id = res["job_id"]
            break
            
    logger.info(f"Generating candidates for video {video_id}")
    update_job_sync(job_id, "analyzing", 40, "Generating clip candidates...")
    
    try:
        with SyncSessionLocal() as session:
            video = session.query(Video).filter_by(id=video_id).first()
            if not video:
                raise ValueError(f"Video {video_id} not found")
            storage_key = video.local_path
            transcript_json = video.transcript

        if not transcript_json:
            raise ValueError(f"Video {video_id} has no transcript data.")
            
        transcription_result = json.loads(transcript_json)
        segments = transcription_result.get("segments", [])
        
        candidates_storage_key = f"videos/{video_id}/candidates.json"
        scenes_storage_key = f"videos/{video_id}/scenes.json"
        scenes = []
        
        try:
            with managed_download_sync(storage_key=scenes_storage_key) as temp_scenes_path:
                with open(temp_scenes_path, "r") as f:
                    scenes = json.load(f)
        except Exception as e:
            logger.warning(f"Could not retrieve scenes for {video_id}, proceeding without them: {e}")
            
        with managed_download_sync(storage_key=storage_key) as temp_video_path:
            with managed_upload_sync(
                owner_type="video",
                owner_id=video_id,
                artifact_type=ArtifactType.CANDIDATES,
                storage_key=candidates_storage_key,
                retention_policy="persistent",
                processing_version="v1"
            ) as temp_candidates_path:
                
                # Generate candidates
                candidates = build_candidate_windows(
                    segments,
                    video_path=temp_video_path,
                    scenes=scenes
                )
                
                # Save candidates to artifact
                with open(temp_candidates_path, "w") as f:
                    json.dump(candidates, f)
                    
                candidate_hash = hashlib.md5(json.dumps(candidates, sort_keys=True).encode()).hexdigest()
        
    except Exception as e:
        logger.error(f"Candidate generation failed: {e}")
        update_job_sync(job_id, "failed", 100, f"Candidate generation failed: {e}")
        raise self.retry(exc=e, countdown=30)
    
    return {"video_id": video_id, "job_id": job_id, "candidate_set_hash": candidate_hash}


@celery_app.task(
    bind=True,
    name="scoring",
    **DEFAULT_RETRY_KWARGS,
)
def scoring_task(self, result: dict):
    """
    Scores the generated candidates using Ollama.
    """
    import json
    import asyncio
    import tempfile
    from pathlib import Path
    from backend.services.clip_scorer import ai_score_candidates
    from backend.models.models import ArtifactType, ArtifactStatus
    from backend.models.artifact_sync import managed_download_sync, managed_upload_sync

    video_id = result.get("video_id")
    job_id = result.get("job_id")
    candidates_storage_key = f"videos/{video_id}/candidates.json"
    
    logger.info(f"Scoring candidates for video {video_id}")
    update_job_sync(job_id, "analyzing", 60, "Scoring candidates...")
    
    try:
        with managed_download_sync(storage_key=candidates_storage_key) as temp_candidates_path:
            with open(temp_candidates_path, "r") as f:
                candidates = json.load(f)
                
            # Call the async ai_score_candidates
            scored_clips = asyncio.run(ai_score_candidates(candidates, top_n=5))
            
            # Convert scored_clips back to dicts for JSON serialization
            scored_clips_dicts = [
                {
                    "start": clip.start,
                    "end": clip.end,
                    "duration": clip.duration,
                    "text": clip.text,
                    "score": clip.score,
                    "title": clip.title,
                    "reason": clip.reason,
                    "description": getattr(clip, "description", ""),
                    "hashtags": getattr(clip, "hashtags", ""),
                    "pinned_comment": getattr(clip, "pinned_comment", "")
                }
                for clip in scored_clips
            ]
            
            scored_storage_key = f"videos/{video_id}/scored_clips.json"
            with managed_upload_sync(
                owner_type="video",
                owner_id=video_id,
                artifact_type=ArtifactType.SCORED_CLIPS,
                storage_key=scored_storage_key,
                retention_policy="persistent",
                processing_version="v1"
            ) as temp_scored_path:
                # Save scored clips to artifact
                with open(temp_scored_path, "w") as f:
                    json.dump(scored_clips_dicts, f)
            
        result["scoring_version"] = "v1"
        
    except Exception as e:
        logger.error(f"Scoring failed: {e}")
        update_job_sync(job_id, "failed", 100, f"Scoring failed: {e}")
        raise self.retry(exc=e, countdown=30)
        
    return result


@celery_app.task(
    bind=True,
    name="clip_selection",
    **DEFAULT_RETRY_KWARGS,
)
def clip_selection_task(self, result: dict):
    """
    Selects top candidates and persists them to the Clip table.
    Ensures idempotency using run_identity.
    Returns: list of created clip_ids.
    """
    import json
    from pathlib import Path
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip
    from backend.models.db_sync import save_clip_record

    from backend.models.artifact_sync import managed_download_sync

    video_id = result.get("video_id")
    job_id = result.get("job_id")
    candidate_hash = result.get("candidate_set_hash", "default")
    score_version = result.get("scoring_version", "default")
    scored_storage_key = f"videos/{video_id}/scored_clips.json"
    
    run_identity = f"{job_id}_{score_version}_{candidate_hash}"
    
    logger.info(f"Selecting clips for video {video_id} with run identity {run_identity}")
    update_job_sync(job_id, "selecting", 80, "Selecting best clips...")
    
    try:
        with managed_download_sync(storage_key=scored_storage_key) as temp_scored_path:
            with open(temp_scored_path, "r") as f:
                scored_clips = json.load(f)
                
            # Check idempotency: Have we already created clips for this run?
            with SyncSessionLocal() as session:
                existing_clips = session.query(Clip).filter_by(run_identity=run_identity).all()
                if existing_clips:
                    logger.info(f"Clips already exist for run_identity {run_identity}, returning existing IDs.")
                    return [c.id for c in existing_clips]
                    
            # Persist clips
            clip_ids = []
            for i, clip_data in enumerate(scored_clips):
                # Create a deterministic or new UUID? Let's use new UUID, since we checked run_identity
                import uuid
                clip_id = str(uuid.uuid4())
                save_clip_record(
                    clip_id=clip_id,
                    video_id=video_id,
                    title=clip_data.get("title", f"Clip {i+1}"),
                    start=clip_data.get("start", 0.0),
                    end=clip_data.get("end", 0.0),
                    duration=clip_data.get("duration", 0.0),
                    score=clip_data.get("score", 0.0),
                    output_path="",
                    thumbnail_path="",
                    transcript_segment=clip_data.get("text", "")
                )
                # Update extra fields
                with SyncSessionLocal() as session:
                    db_clip = session.query(Clip).filter_by(id=clip_id).first()
                    if db_clip:
                        db_clip.run_identity = run_identity
                        db_clip.description = clip_data.get("description", "")
                        db_clip.tags = json.dumps(clip_data.get("hashtags", "").split())
                        db_clip.pinned_comment = clip_data.get("pinned_comment", "")
                        session.commit()
                clip_ids.append(clip_id)
            
    except Exception as e:
        logger.error(f"Clip selection failed: {e}")
        update_job_sync(job_id, "failed", 100, f"Clip selection failed: {e}")
        raise self.retry(exc=e, countdown=30)
        
    return clip_ids
