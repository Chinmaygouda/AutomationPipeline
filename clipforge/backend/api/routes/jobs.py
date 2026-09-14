"""API Routes — Jobs (real-time status polling + manual cancel)"""
import asyncio
import json
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func, case
from backend.models.database import get_db, AsyncSessionLocal
from backend.models.models import Job, JobStatus

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


def _job_dict(j: Job) -> dict:
    return {
        "id": j.id,
        "video_id": j.video_id,
        "source_url": j.source_url,
        "source_title": j.source_title,
        "status": j.status,
        "progress": j.progress,
        "current_step": j.current_step,
        "error_message": j.error_message,
        "celery_task_id": j.celery_task_id,
        "created_at": j.created_at.isoformat() if j.created_at else None,
        "updated_at": j.updated_at.isoformat() if j.updated_at else None,
    }


@router.get("/")
async def list_jobs(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Job).order_by(desc(Job.created_at)).limit(20))
    jobs = result.scalars().all()
    return [_job_dict(j) for j in jobs]


@router.get("/active")
async def list_active_jobs(db: AsyncSession = Depends(get_db)):
    """Return all non-terminal jobs (pending/downloading/transcribing/etc)."""
    terminal = [JobStatus.COMPLETED, JobStatus.COMPLETED_WITH_FAILURES, JobStatus.FAILED]
    result = await db.execute(
        select(Job)
        .where(Job.status.not_in([s.value for s in terminal]))
        .order_by(Job.created_at)
    )
    jobs = result.scalars().all()
    return [_job_dict(j) for j in jobs]


@router.get("/queue-count")
async def queue_count(db: AsyncSession = Depends(get_db)):
    """Number of jobs currently pending or in-progress."""
    terminal = [JobStatus.COMPLETED.value, JobStatus.COMPLETED_WITH_FAILURES.value, JobStatus.FAILED.value]
    result = await db.execute(
        select(func.count()).select_from(Job).where(Job.status.not_in(terminal))
    )
    return {"count": result.scalar_one()}


@router.get("/stats")
async def get_job_stats(db: AsyncSession = Depends(get_db)):
    """
    Return a live pipeline queue health summary.
    GET /api/jobs/stats
    """
    result = await db.execute(
        select(
            func.count().label("total"),
            func.sum(case((Job.status.in_([JobStatus.COMPLETED.value, JobStatus.COMPLETED_WITH_FAILURES.value]), 1), else_=0)).label("done"),
            func.sum(case((Job.status == JobStatus.FAILED.value, 1), else_=0)).label("failed"),
            func.sum(case((Job.status.in_([
                JobStatus.DOWNLOADING.value,
                JobStatus.VALIDATING.value,
                JobStatus.TRANSCRIBING.value,
                JobStatus.ANALYZING.value,
                JobStatus.SELECTING.value,
                JobStatus.CLIPPING_IN_PROGRESS.value
            ]), 1), else_=0)).label("active"),
            func.sum(case((Job.status == JobStatus.PENDING.value, 1), else_=0)).label("pending"),
        ).select_from(Job)
    )
    row = result.one()

    # Last failed job info
    last_fail_result = await db.execute(
        select(Job)
        .where(Job.status == JobStatus.FAILED.value)
        .order_by(desc(Job.updated_at))
        .limit(1)
    )
    last_fail = last_fail_result.scalar_one_or_none()

    return {
        "queue": {
            "total": row.total or 0,
            "active": row.active or 0,
            "pending": row.pending or 0,
            "done": row.done or 0,
            "failed": row.failed or 0,
        },
        "last_failure": {
            "job_id": last_fail.id if last_fail else None,
            "source_title": last_fail.source_title if last_fail else None,
            "error": last_fail.error_message if last_fail else None,
            "failed_at": last_fail.updated_at.isoformat() if last_fail and last_fail.updated_at else None,
        } if last_fail else None,
    }


@router.get("/{job_id}")
async def get_job(job_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Job).where(Job.id == job_id))
    job = result.scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return _job_dict(job)


@router.delete("/{job_id}")
async def cancel_job(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Cancel and remove a job from the queue.
    - If the job has a Celery task running, revokes it (terminates the worker process).
    - Marks the job as failed with a user-cancelled message in the DB.
    """
    result = await db.execute(select(Job).where(Job.id == job_id))
    job = result.scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    # Revoke the Celery task if it is still active
    if job.celery_task_id:
        try:
            from backend.tasks.celery_app import celery_app
            celery_app.control.revoke(job.celery_task_id, terminate=True, signal="SIGTERM")
            print(f"[ClipForge] Revoked Celery task {job.celery_task_id} for job {job_id}")
        except Exception as e:
            print(f"[ClipForge] Could not revoke Celery task: {e}")

    # Delete job record from database completely
    await db.delete(job)
    await db.commit()
    return {"message": "Job deleted successfully", "job_id": job_id}


@router.websocket("/ws/{job_id}")
async def job_status_ws(websocket: WebSocket, job_id: str):
    """
    WebSocket endpoint — streams real-time job status for a given job_id.
    Sends a JSON update every second until job reaches terminal state (done/failed).
    """
    await websocket.accept()
    terminal_statuses = {JobStatus.COMPLETED.value, JobStatus.COMPLETED_WITH_FAILURES.value, JobStatus.FAILED.value}
    last_payload: str = ""

    try:
        while True:
            async with AsyncSessionLocal() as db:
                result = await db.execute(select(Job).where(Job.id == job_id))
                job = result.scalar_one_or_none()

            if job is None:
                await websocket.send_text(json.dumps({"error": "Job not found", "job_id": job_id}))
                break

            payload = json.dumps(_job_dict(job))

            # Only push if something changed (avoids unnecessary re-renders)
            if payload != last_payload:
                await websocket.send_text(payload)
                last_payload = payload

            # Close gracefully once terminal
            if job.status in terminal_statuses:
                break

            await asyncio.sleep(1.0)

    except WebSocketDisconnect:
        pass  # Client closed connection — clean exit
    except Exception as e:
        try:
            await websocket.send_text(json.dumps({"error": str(e), "job_id": job_id}))
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


@router.post("/{job_id}/retry")
async def retry_failed_job(job_id: str, db: AsyncSession = Depends(get_db)):
    """
    Manually retry a failed job by re-submitting it as a fresh Celery task.
    POST /api/jobs/{job_id}/retry
    """
    result = await db.execute(select(Job).where(Job.id == job_id))
    job = result.scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.status != JobStatus.FAILED.value:
        raise HTTPException(
            status_code=400,
            detail=f"Job is not in 'failed' state (current: '{job.status}'). Only failed jobs can be retried."
        )
    if not job.source_url:
        raise HTTPException(status_code=400, detail="Job has no source_url — cannot retry without original URL")

    # Reset job status to pending
    job.status = JobStatus.PENDING.value
    job.progress = 0
    job.current_step = "Re-queued for retry"
    job.error_message = None
    await db.commit()

    # Re-queue as a fresh Celery task
    try:
        from backend.tasks.orchestration import start_video_processing_task
        task = start_video_processing_task.apply_async(
            kwargs={
                "job_id": job.id,
                "youtube_url": job.source_url,
                "auto_publish": False,
                "clip_mode": "manual",
            },
            task_id=job.id
        )
        job.celery_task_id = task.id
        await db.commit()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to re-queue job: {e}")

    return {
        "status": "retried",
        "job_id": job.id,
        "new_celery_task_id": task.id,
        "source_url": job.source_url,
        "message": "Job re-queued successfully. Monitor progress at GET /api/jobs/{job_id}",
    }
