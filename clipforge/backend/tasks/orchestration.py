import logging
from celery import chain, group, chord
from backend.tasks.celery_app import celery_app
from backend.models.db_sync import update_job_sync, update_clip_status_sync

logger = logging.getLogger(__name__)

# --- FAILURE HANDLERS ---

@celery_app.task(name="handle_pipeline_failure")
def handle_pipeline_failure_task(request, exc, traceback, job_id=None, clip_id=None, stage=None):
    """
    Explicit error callback for chords, chains, and groups.
    Persists: failed stage, task ID, exception class, error message.
    """
    task_id = request.id
    error_msg = f"{type(exc).__name__}: {str(exc)}"
    logger.error(f"[Pipeline Failure] job={job_id} clip={clip_id} stage={stage} task={task_id} err={error_msg}")
    
    if clip_id:
        update_clip_status_sync(clip_id, "failed", error_msg=error_msg)
    elif job_id:
        update_job_sync(job_id, "failed", 0, f"Failed at {stage}", error=error_msg)


# --- ORCHESTRATION WORKFLOW ---

@celery_app.task(name="start_video_processing")
def start_video_processing_task(job_id: str, youtube_url: str = None, local_path: str = None, **kwargs):
    """
    Entrypoint. Triggers the top-level video processing chain and chord.
    """
    from backend.tasks.video_tasks import download_task, validate_media_task, transcription_task, scene_detection_task
    from backend.tasks.analysis_tasks import candidate_generation_task, scoring_task, clip_selection_task
    from backend.tasks.audio_tasks import extract_audio_task
    
    # Base error callback for job-level failures
    job_err_cb = handle_pipeline_failure_task.s(job_id=job_id, stage="job_orchestration")

    # 2. Parallel fan-out: Transcribe & Scene Detect -> Fan-in: Candidate Gen + Selection
    post_analysis_chain = chain(
        candidate_generation_task.s(),
        scoring_task.s(),
        clip_selection_task.s(),
        orchestration_callback_task.s(job_id=job_id)
    )

    analysis_chord = chord(
        header=[transcription_task.s(), scene_detection_task.s()],
        body=post_analysis_chain
    )

    # Combine prep and analysis sequentially
    full_workflow = chain(
        download_task.s(job_id=job_id, youtube_url=youtube_url, local_path=local_path, **kwargs),
        validate_media_task.s(),
        extract_audio_task.s(),
        analysis_chord
    ).on_error(job_err_cb)
    
    full_workflow.apply_async(queue="celery")


@celery_app.task(name="orchestration_callback")
def orchestration_callback_task(clip_ids: list[str], job_id: str = None):
    """
    Receives selected clip IDs from `clip_selection_task`.
    Dispatches a parallel group of independent clip workflows.
    """
    from backend.tasks.clip_tasks import reframe_task, render_task, output_validation_task, publish_task
    
    logger.info(f"Orchestrating {len(clip_ids)} clips for job {job_id}")
    
    clip_chains = []
    for clip_id in clip_ids:
        # Per-clip error callback
        clip_err_cb = handle_pipeline_failure_task.s(job_id=job_id, clip_id=clip_id, stage="clip_workflow")
        
        c_chain = chain(
            reframe_task.s(clip_id),
            render_task.s(),
            output_validation_task.s(),
            publish_task.s()
        ).on_error(clip_err_cb)
        
        clip_chains.append(c_chain)
    
    job_completion_cb = job_completion_aggregation_task.s(job_id=job_id)

    # Execute all clips in parallel, then aggregate job completion
    clip_group = chord(group(clip_chains), body=job_completion_cb)
    clip_group.apply_async(queue="celery")


@celery_app.task(name="job_completion_aggregation")
def job_completion_aggregation_task(results, job_id: str):
    """
    Executed after all clip workflows finish (success or failure).
    Marks the overall job as completed or failed based on clip statuses.
    Idempotent: querying the DB ensures it computes the true state.
    """
    logger.info(f"All clip workflows completed for job {job_id}. Aggregating results...")
    
    from backend.models.database import SyncSessionLocal
    from backend.models.models import Clip, Job
    
    with SyncSessionLocal() as session:
        job = session.query(Job).filter_by(id=job_id).first()
        if not job or not job.video_id:
            update_job_sync(job_id, "failed", 100, "Job or video_id not found")
            return
            
        clips = session.query(Clip).filter_by(video_id=job.video_id).all()
        # Determine aggregate status
        if not clips:
            update_job_sync(job_id, "failed", 100, "No clips generated")
            return
            
        failed_clips = [c for c in clips if c.status == "failed"]
        if len(failed_clips) == len(clips):
            update_job_sync(job_id, "failed", 100, f"All {len(clips)} clips failed")
        elif failed_clips:
            update_job_sync(job_id, "completed_with_failures", 100, f"{len(failed_clips)}/{len(clips)} clips failed")
        else:
            update_job_sync(job_id, "completed", 100, "All clips processed successfully")


@celery_app.task(name="backend.tasks.orchestration.stale_recovery_task")
def stale_recovery_task():
    """
    Celery Beat task that finds RUNNING TaskExecutions without a recent heartbeat,
    and transitions them to FAILED so that Celery redelivery can claim them.
    """
    from backend.models.database import SyncSessionLocal
    from backend.models.models import TaskExecution, TaskExecutionStatus
    from datetime import datetime, timezone, timedelta
    
    logger.info("Running stale execution recovery...")
    now = datetime.now(timezone.utc)
    threshold = now - timedelta(minutes=10)
    
    recovered = 0
    with SyncSessionLocal() as session:
        stale_tasks = session.query(TaskExecution).filter(
            TaskExecution.status == TaskExecutionStatus.RUNNING.value,
            TaskExecution.last_heartbeat < threshold
        ).all()
        
        for task in stale_tasks:
            logger.warning(f"TaskExecution {task.id} (operation: {task.operation}) is stale. Marking as FAILED.")
            task.status = TaskExecutionStatus.FAILED.value
            task.failure_reason = "Stale execution timeout (no heartbeat)"
            recovered += 1
            
        session.commit()
        
    logger.info(f"Recovered {recovered} stale tasks.")
