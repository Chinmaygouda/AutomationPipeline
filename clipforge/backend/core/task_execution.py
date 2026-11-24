import logging
from datetime import datetime, timezone
from sqlalchemy.exc import IntegrityError
from sqlalchemy.dialects.postgresql import insert
from backend.models.database import SyncSessionLocal
from backend.models.models import TaskExecution, TaskExecutionStatus
from celery.exceptions import Ignore

logger = logging.getLogger(__name__)

def claim_task_execution(
    session,
    task_id: str,
    job_id: str,
    clip_id: str,
    operation: str,
    idempotency_key: str,
    worker_id: str
) -> TaskExecution:
    """
    Attempts to claim a task execution safely using INSERT ... ON CONFLICT DO NOTHING.
    Returns the current TaskExecution state. If it was already completed by another worker,
    the returned TaskExecution will have status == TaskExecutionStatus.SUCCEEDED.
    """
    now = datetime.now(timezone.utc)
    
    # Ensure job_id exists in jobs table to satisfy foreign key constraint
    valid_job_id = None
    if job_id:
        from backend.models.models import Job
        job_exists = session.query(Job.id).filter_by(id=job_id).first()
        if job_exists:
            valid_job_id = job_id
        elif clip_id:
            from backend.models.models import Clip
            clip = session.query(Clip.video_id).filter_by(id=clip_id).first()
            if clip:
                job_by_video = session.query(Job.id).filter_by(video_id=clip.video_id).order_by(Job.created_at.desc()).first()
                if job_by_video:
                    valid_job_id = job_by_video[0]
    elif clip_id:
        from backend.models.models import Clip, Job
        clip = session.query(Clip.video_id).filter_by(id=clip_id).first()
        if clip:
            job_by_video = session.query(Job.id).filter_by(video_id=clip.video_id).order_by(Job.created_at.desc()).first()
            if job_by_video:
                valid_job_id = job_by_video[0]

    stmt = insert(TaskExecution).values(
        id=task_id,
        task_id=task_id,
        job_id=valid_job_id,
        clip_id=clip_id,
        operation=operation,
        status=TaskExecutionStatus.RUNNING.value,
        attempt=1,
        retry_count=0,
        worker_id=worker_id,
        started_at=now,
        last_heartbeat=now,
        idempotency_key=idempotency_key
    )
    
    # On conflict, do not update (we just want to see what's there)
    stmt = stmt.on_conflict_do_nothing(index_elements=['idempotency_key'])
    
    session.execute(stmt)
    session.commit()
    
    # Now retrieve the authoritative record
    record = session.query(TaskExecution).filter_by(idempotency_key=idempotency_key).first()
    return record


def check_and_claim_execution(
    task_id: str,
    job_id: str,
    clip_id: str,
    operation: str,
    idempotency_key: str,
    worker_id: str
):
    """
    High-level helper to wrap the reconciliation logic.
    Raises celery.exceptions.Ignore if another worker is handling it or it's done.
    """
    with SyncSessionLocal() as session:
        record = claim_task_execution(
            session=session,
            task_id=task_id,
            job_id=job_id,
            clip_id=clip_id,
            operation=operation,
            idempotency_key=idempotency_key,
            worker_id=worker_id
        )
        
        # Check status of execution record
        if record.status == TaskExecutionStatus.SUCCEEDED.value:
            logger.info(f"[{operation}] idempotency key {idempotency_key} already completed by {record.id}.")
            raise Ignore()

        if record.status in (TaskExecutionStatus.FAILED.value, TaskExecutionStatus.RETRYING.value):
            logger.info(f"[{operation}] Previous execution {record.id} in state {record.status}. Allowing retry.")
            record.attempt = (record.attempt or 0) + 1
            record.retry_count = (record.retry_count or 0) + 1
            record.status = TaskExecutionStatus.RUNNING.value
            record.task_id = task_id
            record.worker_id = worker_id
            record.last_heartbeat = datetime.now(timezone.utc)
            session.commit()
            return record

        if record.status == TaskExecutionStatus.RUNNING.value:
            if record.id == task_id or record.task_id == task_id:
                return record

            # Is it stale? Let's check heartbeat
            now = datetime.now(timezone.utc)
            if record.last_heartbeat is None:
                delta_seconds = float("inf")
            else:
                lh = record.last_heartbeat.replace(tzinfo=timezone.utc) if record.last_heartbeat.tzinfo is None else record.last_heartbeat
                delta_seconds = (now - lh).total_seconds()

            if delta_seconds > 300:  # 5 minutes
                logger.warning(f"[{operation}] Task {record.id} seems stale. Taking over.")
                record.task_id = task_id
                record.worker_id = worker_id
                record.last_heartbeat = now
                session.commit()
                return record

            logger.info(f"[{operation}] idempotency key {idempotency_key} is currently running by {record.id}.")
            raise Ignore()

        raise Ignore()

def heartbeat_task_execution(task_id: str):
    """
    Updates the last_heartbeat timestamp for a running task,
    and refreshes the parent Job.updated_at to prevent false stale-reaper timeouts.
    """
    try:
        with SyncSessionLocal() as session:
            tx = session.query(TaskExecution).filter(
                (TaskExecution.id == task_id) | (TaskExecution.task_id == task_id)
            ).first()
            if tx and tx.status == TaskExecutionStatus.RUNNING.value:
                now = datetime.now(timezone.utc)
                tx.last_heartbeat = now
                if tx.job_id:
                    from backend.models.models import Job
                    job = session.query(Job).filter_by(id=tx.job_id).first()
                    if job and job.status not in ("completed", "failed", "cancelled"):
                        job.updated_at = now
                session.commit()
    except Exception as e:
        logger.error(f"Failed to heartbeat task execution {task_id}: {e}")

import threading
from contextlib import contextmanager

@contextmanager
def execution_heartbeater(task_id: str, interval: int = 30):
    """
    Context manager that spawns a background thread to periodically heartbeat a TaskExecution.
    Pulses immediately on entry, then every interval seconds, and once more on clean exit.
    """
    stop_event = threading.Event()
    # Immediate pulse on context entry
    heartbeat_task_execution(task_id)

    def _beat():
        while not stop_event.wait(interval):
            heartbeat_task_execution(task_id)
            
    t = threading.Thread(target=_beat, daemon=True)
    t.start()
    try:
        yield
    finally:
        stop_event.set()
        t.join(timeout=2.0)
        # Final heartbeat pulse on exit
        heartbeat_task_execution(task_id)
