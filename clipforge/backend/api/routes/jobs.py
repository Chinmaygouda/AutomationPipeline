"""API Routes — Jobs (real-time status polling + manual cancel)"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func
from backend.models.database import get_db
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
    terminal = [JobStatus.DONE, JobStatus.FAILED]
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
    terminal = [JobStatus.DONE.value, JobStatus.FAILED.value]
    result = await db.execute(
        select(func.count()).select_from(Job).where(Job.status.not_in(terminal))
    )
    return {"count": result.scalar_one()}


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
            from backend.tasks.process_video import celery_app
            celery_app.control.revoke(job.celery_task_id, terminate=True, signal="SIGTERM")
            print(f"[ClipForge] Revoked Celery task {job.celery_task_id} for job {job_id}")
        except Exception as e:
            print(f"[ClipForge] Could not revoke Celery task: {e}")

    # Mark as failed (cancelled)
    job.status = JobStatus.FAILED.value
    job.error_message = "Cancelled by user."
    job.current_step = "Cancelled"
    await db.commit()
    return {"message": "Job cancelled successfully", "job_id": job_id}
