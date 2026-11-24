"""
test_domain2_celery_db_reliability.py
======================================
Comprehensive verification test suite for Domain 2:
Backend Celery Pipeline & Database Reliability.

Covers:
1. orchestration_callback_task:
   - Empty clip_ids directly dispatches job_completion_aggregation_task without
     deadlocking in chord(group([])).
   - Non-empty clip_ids constructs parallel clip chain chord and triggers job status update.
2. stale_recovery_task:
   - Identifies RUNNING TaskExecution instances with heartbeat older than 10 minutes.
   - Transitions stale TaskExecution to FAILED with descriptive timeout reason.
   - Transitions associated in-progress Clip to failed.
   - Preserves already completed or failed Clips.
   - Preserves non-stale (recent heartbeat) TaskExecution records.
   - Triggers background queue drain when stale tasks are recovered, skips drain when 0 recovered.
3. check_and_claim_execution:
   - Failed or retrying execution is legitimately retried (increments attempt & retry_count,
     updates worker/task ID, sets status RUNNING).
   - Re-entrant claim with matching task_id is permitted.
   - Stale running execution (>300s heartbeat delta) is taken over by new worker.
   - Active running execution (<=300s heartbeat delta) raises celery.exceptions.Ignore.
   - Succeeded execution raises celery.exceptions.Ignore.
4. TaskExecution.job_id CASCADE:
   - Model mapped column metadata declares ForeignKey("jobs.id", ondelete="CASCADE"), nullable=True.
   - Relational cascade deletion verified under SQLite with PRAGMA foreign_keys = ON.
   - Multi-job cascade isolation: deleting parent Job A deletes child TaskExecution A only.
   - Nullable job_id: TaskExecution with job_id=None survives when jobs are deleted.
5. dispatch_next_queued_manual_jobs_sync dialect safety:
   - Safely executes on non-PostgreSQL (e.g. SQLite) without with_for_update(skip_locked=True).
   - Applies with_for_update(skip_locked=True) when connected to PostgreSQL dialect.
   - Resilient against dialect inspection exceptions without unhandled crashes.
"""

import uuid
from datetime import datetime, timezone, timedelta
from unittest.mock import patch, MagicMock

import pytest
from celery.exceptions import Ignore
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker

from backend.core.task_execution import check_and_claim_execution
from backend.models.models import (
    Base,
    Clip,
    Job,
    JobStatus,
    TaskExecution,
    TaskExecutionStatus,
    Video,
)
from backend.services.queue_manager import (
    dispatch_next_queued_manual_jobs_sync,
    MAX_CONCURRENT_MANUAL_JOBS,
)
from backend.tasks.orchestration import (
    orchestration_callback_task,
    stale_recovery_task,
)


# ==============================================================================
# FIXTURES
# ==============================================================================

@pytest.fixture
def sqlite_db_engine():
    """In-memory SQLite engine with PRAGMA foreign_keys = ON for cascade testing."""
    engine = create_engine("sqlite:///:memory:")

    @event.listens_for(engine, "connect")
    def enable_sqlite_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON;")
        cursor.close()

    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def sqlite_session(sqlite_db_engine):
    """Isolated session bound to in-memory SQLite engine."""
    with Session(sqlite_db_engine) as session:
        yield session


# ==============================================================================
# 1. ORCHESTRATION CALLBACK TASK (EMPTY CLIPS CHORD DEADLOCK PREVENTION)
# ==============================================================================

class TestOrchestrationCallbackEmptyClips:
    """Verifies that empty clip_ids prevents chord(group([])) Redis deadlock."""

    def test_orchestration_callback_empty_clips_dispatches_aggregation_directly(self):
        """When clip_ids is empty, job_completion_aggregation_task is invoked directly."""
        job_id = f"job_empty_{uuid.uuid4().hex[:8]}"

        with patch("backend.tasks.orchestration.job_completion_aggregation_task.apply_async") as mock_agg, \
             patch("backend.tasks.orchestration.chord") as mock_chord:
            
            orchestration_callback_task(clip_ids=[], job_id=job_id)

            # Verification: direct completion dispatch without chord
            mock_agg.assert_called_once_with(args=[[], job_id], queue="celery")
            mock_chord.assert_not_called()

    def test_orchestration_callback_with_clips_builds_and_dispatches_chord(self):
        """When clip_ids has items, chord with parallel clip workflows is constructed."""
        job_id = f"job_active_{uuid.uuid4().hex[:8]}"
        clip_ids = [f"c_{uuid.uuid4().hex[:6]}", f"c_{uuid.uuid4().hex[:6]}"]

        mock_chord_instance = MagicMock()
        with patch("backend.tasks.orchestration.update_job_sync") as mock_update, \
             patch("backend.tasks.orchestration.chord", return_value=mock_chord_instance) as mock_chord, \
             patch("backend.tasks.orchestration.job_completion_aggregation_task.apply_async") as mock_agg:

            orchestration_callback_task(clip_ids=clip_ids, job_id=job_id)

            # Should update job progress
            mock_update.assert_called_once()
            assert "clipping_in_progress" in mock_update.call_args[0]
            # Should not call aggregation directly
            mock_agg.assert_not_called()
            # Should call chord
            mock_chord.assert_called_once()
            # Chord workflow should be dispatched
            mock_chord_instance.apply_async.assert_called_once_with(queue="celery")


# ==============================================================================
# 2. STALE RECOVERY TASK (TASK & ORPHANED CLIP RECOVERY + DRAIN)
# ==============================================================================

class TestStaleRecoveryTask:
    """Verifies Celery Beat stale execution reaper."""

    def test_stale_recovery_transitions_stale_execution_and_in_progress_clip(self, sqlite_db_engine):
        """Stale running task is transitioned to FAILED, associated in-progress Clip is marked failed, and queue drained."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        now = datetime.now(timezone.utc)
        stale_time = now - timedelta(minutes=15)
        fresh_time = now - timedelta(minutes=2)

        clip_id_stale = f"clip_stale_{uuid.uuid4().hex[:8]}"
        clip_id_fresh = f"clip_fresh_{uuid.uuid4().hex[:8]}"
        task_id_stale = f"task_stale_{uuid.uuid4().hex[:8]}"
        task_id_fresh = f"task_fresh_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            # Create video parent
            vid = Video(id=f"v_{uuid.uuid4().hex[:8]}", title="Test Video")
            s.add(vid)
            s.commit()

            # Create in-progress clip for stale task
            clip_stale = Clip(
                id=clip_id_stale,
                video_id=vid.id,
                title="Stale In-Progress Clip",
                status="processing",
                start_time=0.0,
                end_time=10.0,
                duration=10.0,
            )
            # Create in-progress clip for fresh task
            clip_fresh = Clip(
                id=clip_id_fresh,
                video_id=vid.id,
                title="Fresh In-Progress Clip",
                status="processing",
                start_time=10.0,
                end_time=20.0,
                duration=10.0,
            )
            s.add_all([clip_stale, clip_fresh])
            s.commit()

            # Create stale task execution (>10m no heartbeat)
            task_stale = TaskExecution(
                id=task_id_stale,
                task_id=task_id_stale,
                clip_id=clip_id_stale,
                operation="render_task",
                status=TaskExecutionStatus.RUNNING.value,
                last_heartbeat=stale_time,
            )
            # Create fresh task execution (<10m heartbeat)
            task_fresh = TaskExecution(
                id=task_id_fresh,
                task_id=task_id_fresh,
                clip_id=clip_id_fresh,
                operation="render_task",
                status=TaskExecutionStatus.RUNNING.value,
                last_heartbeat=fresh_time,
            )
            s.add_all([task_stale, task_fresh])
            s.commit()

        # Run stale_recovery_task with SyncSessionLocal patched in backend.models.database
        with patch("backend.models.database.SyncSessionLocal", SessionClass), \
             patch("backend.services.queue_manager.trigger_queue_drain_background") as mock_drain:

            stale_recovery_task()

            mock_drain.assert_called_once()

        # Verify database state after recovery
        with SessionClass() as s:
            rec_stale = s.query(TaskExecution).filter_by(id=task_id_stale).first()
            assert rec_stale.status == TaskExecutionStatus.FAILED.value
            assert "Stale execution timeout" in (rec_stale.failure_reason or "")

            c_stale = s.query(Clip).filter_by(id=clip_id_stale).first()
            assert c_stale.status == "failed"

            rec_fresh = s.query(TaskExecution).filter_by(id=task_id_fresh).first()
            assert rec_fresh.status == TaskExecutionStatus.RUNNING.value

            c_fresh = s.query(Clip).filter_by(id=clip_id_fresh).first()
            assert c_fresh.status == "processing"

    def test_stale_recovery_preserves_completed_and_failed_clips(self, sqlite_db_engine):
        """Stale task linked to an already completed or failed Clip does not overwrite Clip status."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        now = datetime.now(timezone.utc)
        stale_time = now - timedelta(minutes=20)

        clip_id_completed = f"clip_comp_{uuid.uuid4().hex[:8]}"
        clip_id_already_failed = f"clip_fail_{uuid.uuid4().hex[:8]}"
        task_id_1 = f"t1_{uuid.uuid4().hex[:8]}"
        task_id_2 = f"t2_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            vid = Video(id=f"v_{uuid.uuid4().hex[:8]}", title="Test Video 2")
            s.add(vid)
            s.commit()

            c_comp = Clip(
                id=clip_id_completed,
                video_id=vid.id,
                title="Completed Clip",
                status="completed",
                start_time=0.0,
                end_time=10.0,
                duration=10.0,
            )
            c_fail = Clip(
                id=clip_id_already_failed,
                video_id=vid.id,
                title="Failed Clip",
                status="failed",
                start_time=10.0,
                end_time=20.0,
                duration=10.0,
            )
            s.add_all([c_comp, c_fail])
            s.commit()

            t1 = TaskExecution(
                id=task_id_1,
                clip_id=clip_id_completed,
                operation="publish_task",
                status=TaskExecutionStatus.RUNNING.value,
                last_heartbeat=stale_time,
            )
            t2 = TaskExecution(
                id=task_id_2,
                clip_id=clip_id_already_failed,
                operation="publish_task",
                status=TaskExecutionStatus.RUNNING.value,
                last_heartbeat=stale_time,
            )
            s.add_all([t1, t2])
            s.commit()

        with patch("backend.models.database.SyncSessionLocal", SessionClass), \
             patch("backend.services.queue_manager.trigger_queue_drain_background") as mock_drain:

            stale_recovery_task()
            mock_drain.assert_called_once()

        with SessionClass() as s:
            c1 = s.query(Clip).filter_by(id=clip_id_completed).first()
            assert c1.status == "completed"

            c2 = s.query(Clip).filter_by(id=clip_id_already_failed).first()
            assert c2.status == "failed"

    def test_stale_recovery_zero_stale_tasks_does_not_trigger_drain(self, sqlite_db_engine):
        """When no stale tasks are found, trigger_queue_drain_background is not called."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)

        with patch("backend.models.database.SyncSessionLocal", SessionClass), \
             patch("backend.services.queue_manager.trigger_queue_drain_background") as mock_drain:

            stale_recovery_task()
            mock_drain.assert_not_called()


# ==============================================================================
# 3. CHECK AND CLAIM EXECUTION (RETRY & STALE TAKEOVER)
# ==============================================================================

class TestCheckAndClaimExecution:
    """Verifies atomic task execution claim, retry handling, and takeover logic."""

    def test_retry_of_failed_execution_increments_attempt_and_sets_running(self, sqlite_db_engine):
        """A task that previously failed is legitimately retried by Celery."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_failed_{uuid.uuid4().hex[:8]}"
        initial_task_id = f"task_orig_{uuid.uuid4().hex[:8]}"
        retry_task_id = f"task_retry_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            initial_record = TaskExecution(
                id=initial_task_id,
                task_id=initial_task_id,
                operation="reframe_task",
                status=TaskExecutionStatus.FAILED.value,
                attempt=1,
                retry_count=0,
                worker_id="celery@worker-1",
                idempotency_key=idemp_key,
                failure_reason="Transient ffmpeg failure",
            )
            s.add(initial_record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            claimed = check_and_claim_execution(
                task_id=retry_task_id,
                job_id=None,
                clip_id=None,
                operation="reframe_task",
                idempotency_key=idemp_key,
                worker_id="celery@worker-2",
            )

            assert claimed.status == TaskExecutionStatus.RUNNING.value
            assert claimed.attempt == 2
            assert claimed.retry_count == 1
            assert claimed.task_id == retry_task_id
            assert claimed.worker_id == "celery@worker-2"

        # Verify DB committed state
        with SessionClass() as s:
            in_db = s.query(TaskExecution).filter_by(idempotency_key=idemp_key).first()
            assert in_db.status == TaskExecutionStatus.RUNNING.value
            assert in_db.attempt == 2
            assert in_db.retry_count == 1
            assert in_db.task_id == retry_task_id
            assert in_db.worker_id == "celery@worker-2"

    def test_retry_of_retrying_execution_increments_attempt(self, sqlite_db_engine):
        """A task in RETRYING state is claimed and marked RUNNING with bumped attempt count."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_retrying_{uuid.uuid4().hex[:8]}"
        initial_task_id = f"task_orig_{uuid.uuid4().hex[:8]}"
        retry_task_id = f"task_retry_2_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            record = TaskExecution(
                id=initial_task_id,
                task_id=initial_task_id,
                operation="render_task",
                status=TaskExecutionStatus.RETRYING.value,
                attempt=2,
                retry_count=1,
                worker_id="celery@worker-1",
                idempotency_key=idemp_key,
            )
            s.add(record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            claimed = check_and_claim_execution(
                task_id=retry_task_id,
                job_id=None,
                clip_id=None,
                operation="render_task",
                idempotency_key=idemp_key,
                worker_id="celery@worker-3",
            )

            assert claimed.status == TaskExecutionStatus.RUNNING.value
            assert claimed.attempt == 3
            assert claimed.retry_count == 2
            assert claimed.task_id == retry_task_id

        with SessionClass() as s:
            in_db = s.query(TaskExecution).filter_by(idempotency_key=idemp_key).first()
            assert in_db.status == TaskExecutionStatus.RUNNING.value
            assert in_db.attempt == 3
            assert in_db.retry_count == 2
            assert in_db.task_id == retry_task_id

    def test_same_task_reentrant_claim_permitted(self, sqlite_db_engine):
        """Re-entrant claim with the same task_id returns the existing record without raising Ignore."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_same_{uuid.uuid4().hex[:8]}"
        task_id = f"task_same_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            record = TaskExecution(
                id=task_id,
                task_id=task_id,
                operation="download_task",
                status=TaskExecutionStatus.RUNNING.value,
                attempt=1,
                retry_count=0,
                worker_id="celery@worker-1",
                idempotency_key=idemp_key,
                last_heartbeat=datetime.now(timezone.utc),
            )
            s.add(record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            claimed = check_and_claim_execution(
                task_id=task_id,
                job_id=None,
                clip_id=None,
                operation="download_task",
                idempotency_key=idemp_key,
                worker_id="celery@worker-1",
            )

            assert claimed.id == task_id
            assert claimed.status == TaskExecutionStatus.RUNNING.value

    def test_stale_running_task_taken_over_by_new_worker(self, sqlite_db_engine):
        """Running task with heartbeat older than 300s is taken over by another worker."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_stale_run_{uuid.uuid4().hex[:8]}"
        stale_task_id = f"task_stale_{uuid.uuid4().hex[:8]}"
        new_task_id = f"task_new_{uuid.uuid4().hex[:8]}"
        stale_heartbeat = datetime.now(timezone.utc) - timedelta(seconds=350)

        with SessionClass() as s:
            record = TaskExecution(
                id=stale_task_id,
                task_id=stale_task_id,
                operation="transcribe_task",
                status=TaskExecutionStatus.RUNNING.value,
                attempt=1,
                retry_count=0,
                worker_id="celery@crashed-worker",
                idempotency_key=idemp_key,
                last_heartbeat=stale_heartbeat,
            )
            s.add(record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            claimed = check_and_claim_execution(
                task_id=new_task_id,
                job_id=None,
                clip_id=None,
                operation="transcribe_task",
                idempotency_key=idemp_key,
                worker_id="celery@new-worker",
            )

            assert claimed.task_id == new_task_id
            assert claimed.worker_id == "celery@new-worker"
            assert claimed.status == TaskExecutionStatus.RUNNING.value

        with SessionClass() as s:
            in_db = s.query(TaskExecution).filter_by(idempotency_key=idemp_key).first()
            assert in_db.task_id == new_task_id
            assert in_db.worker_id == "celery@new-worker"
            assert in_db.status == TaskExecutionStatus.RUNNING.value

    def test_active_running_task_by_another_worker_raises_ignore(self, sqlite_db_engine):
        """Active running task (heartbeat within 300s) raises celery.exceptions.Ignore."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_active_run_{uuid.uuid4().hex[:8]}"
        active_task_id = f"task_act_{uuid.uuid4().hex[:8]}"
        new_task_id = f"task_diff_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            record = TaskExecution(
                id=active_task_id,
                task_id=active_task_id,
                operation="score_task",
                status=TaskExecutionStatus.RUNNING.value,
                attempt=1,
                retry_count=0,
                worker_id="celery@active-worker",
                idempotency_key=idemp_key,
                last_heartbeat=datetime.now(timezone.utc) - timedelta(seconds=30),
            )
            s.add(record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            with pytest.raises(Ignore):
                check_and_claim_execution(
                    task_id=new_task_id,
                    job_id=None,
                    clip_id=None,
                    operation="score_task",
                    idempotency_key=idemp_key,
                    worker_id="celery@other-worker",
                )

    def test_succeeded_task_raises_ignore(self, sqlite_db_engine):
        """Already completed execution raises celery.exceptions.Ignore immediately."""
        SessionClass = sessionmaker(bind=sqlite_db_engine, expire_on_commit=False)
        idemp_key = f"key_succ_{uuid.uuid4().hex[:8]}"
        task_id = f"task_done_{uuid.uuid4().hex[:8]}"

        with SessionClass() as s:
            record = TaskExecution(
                id=task_id,
                task_id=task_id,
                operation="publish_task",
                status=TaskExecutionStatus.SUCCEEDED.value,
                attempt=1,
                retry_count=0,
                worker_id="celery@done-worker",
                idempotency_key=idemp_key,
            )
            s.add(record)
            s.commit()

        with patch("backend.core.task_execution.SyncSessionLocal", SessionClass):
            with pytest.raises(Ignore):
                check_and_claim_execution(
                    task_id=f"new_{task_id}",
                    job_id=None,
                    clip_id=None,
                    operation="publish_task",
                    idempotency_key=idemp_key,
                    worker_id="celery@another-worker",
                )


# ==============================================================================
# 4. TASKEXECUTION.JOB_ID FOREIGN KEY CASCADE
# ==============================================================================

class TestTaskExecutionJobIdCascade:
    """Verifies TaskExecution.job_id cascade configuration and relational deletion."""

    def test_task_execution_job_id_column_metadata(self):
        """TaskExecution.job_id column declares ForeignKey('jobs.id', ondelete='CASCADE') and nullable=True."""
        col = TaskExecution.job_id.property.columns[0]
        assert col.nullable is True, "TaskExecution.job_id must be nullable"

        assert len(col.foreign_keys) == 1, "TaskExecution.job_id must have exactly one ForeignKey"
        fk = next(iter(col.foreign_keys))
        assert fk.target_fullname == "jobs.id", f"Expected target 'jobs.id', got {fk.target_fullname}"
        assert fk.ondelete == "CASCADE", f"Expected ondelete 'CASCADE', got {fk.ondelete}"

    def test_job_deletion_cascades_to_task_executions(self, sqlite_session):
        """Deleting parent Job cascades and deletes associated TaskExecution rows."""
        s = sqlite_session

        job_id = f"job_parent_{uuid.uuid4().hex[:8]}"
        task_id_1 = f"task_child_1_{uuid.uuid4().hex[:8]}"
        task_id_2 = f"task_child_2_{uuid.uuid4().hex[:8]}"

        job = Job(id=job_id, source_title="Cascade Test Job")
        s.add(job)
        s.commit()

        t1 = TaskExecution(id=task_id_1, job_id=job_id, operation="download_task")
        t2 = TaskExecution(id=task_id_2, job_id=job_id, operation="render_task")
        s.add_all([t1, t2])
        s.commit()

        assert s.query(TaskExecution).filter(TaskExecution.job_id == job_id).count() == 2

        # Delete job directly via SQL DELETE to enforce database-level foreign key cascade
        s.execute(text("DELETE FROM jobs WHERE id = :jid"), {"jid": job_id})
        s.commit()

        remaining = s.query(TaskExecution).filter(TaskExecution.job_id == job_id).all()
        assert len(remaining) == 0, f"Expected 0 TaskExecutions after Job cascade, found {len(remaining)}"

    def test_job_cascade_isolation_across_jobs(self, sqlite_session):
        """Deleting Job A deletes only Job A's TaskExecutions, leaving Job B's TaskExecutions intact."""
        s = sqlite_session

        job_a_id = f"job_a_{uuid.uuid4().hex[:8]}"
        job_b_id = f"job_b_{uuid.uuid4().hex[:8]}"
        task_a_id = f"task_a_{uuid.uuid4().hex[:8]}"
        task_b_id = f"task_b_{uuid.uuid4().hex[:8]}"

        job_a = Job(id=job_a_id, source_title="Job A")
        job_b = Job(id=job_b_id, source_title="Job B")
        s.add_all([job_a, job_b])
        s.commit()

        t_a = TaskExecution(id=task_a_id, job_id=job_a_id, operation="task_a")
        t_b = TaskExecution(id=task_b_id, job_id=job_b_id, operation="task_b")
        s.add_all([t_a, t_b])
        s.commit()

        # Delete Job A
        s.execute(text("DELETE FROM jobs WHERE id = :jid"), {"jid": job_a_id})
        s.commit()

        assert s.query(TaskExecution).filter_by(id=task_a_id).first() is None
        assert s.query(TaskExecution).filter_by(id=task_b_id).first() is not None
        assert s.query(Job).filter_by(id=job_b_id).first() is not None

    def test_nullable_job_id_task_execution_survives_job_deletion(self, sqlite_session):
        """TaskExecution with job_id=None survives when arbitrary jobs are deleted."""
        s = sqlite_session

        job_id = f"job_del_{uuid.uuid4().hex[:8]}"
        standalone_task_id = f"task_standalone_{uuid.uuid4().hex[:8]}"

        job = Job(id=job_id, source_title="Job to Delete")
        s.add(job)
        s.commit()

        standalone_task = TaskExecution(id=standalone_task_id, job_id=None, operation="standalone_op")
        s.add(standalone_task)
        s.commit()

        s.execute(text("DELETE FROM jobs WHERE id = :jid"), {"jid": job_id})
        s.commit()

        survivor = s.query(TaskExecution).filter_by(id=standalone_task_id).first()
        assert survivor is not None
        assert survivor.job_id is None


# ==============================================================================
# 5. DISPATCH NEXT QUEUED MANUAL JOBS DIALECT SAFETY
# ==============================================================================

class TestDispatchNextQueuedManualJobsDialectSafety:
    """Verifies dispatch_next_queued_manual_jobs_sync cross-dialect safety."""

    def test_dispatch_executes_safely_on_sqlite(self, sqlite_session):
        """On SQLite (or non-Postgres), query executes cleanly without with_for_update(skip_locked=True)."""
        s = sqlite_session

        job_id = f"job_manual_q_{uuid.uuid4().hex[:8]}"
        job = Job(
            id=job_id,
            channel_id=None,
            is_test=False,
            source_url="https://youtube.com/watch?v=real_user_video_12345",
            status=JobStatus.PENDING.value,
            celery_task_id=None,
        )
        s.add(job)
        s.commit()

        with patch("backend.services.queue_manager.dispatch_celery_job", return_value="celery-dispatched-1"), \
             patch("backend.services.queue_manager.build_dispatch_kwargs_from_job", return_value={}):

            dispatched = dispatch_next_queued_manual_jobs_sync(s)

            assert dispatched == 1
            updated_job = s.query(Job).filter_by(id=job_id).first()
            assert updated_job.celery_task_id == "celery-dispatched-1"
            assert updated_job.current_step == "Starting pipeline..."

    def test_dispatch_applies_with_for_update_on_postgres_dialect(self):
        """When connected to PostgreSQL, with_for_update(skip_locked=True) is applied."""
        mock_session = MagicMock()
        mock_query = MagicMock()
        mock_session.query.return_value = mock_query
        mock_query.filter.return_value = mock_query
        mock_query.order_by.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.with_for_update.return_value = mock_query
        mock_query.all.return_value = []

        # Mock bind dialect as postgresql
        mock_bind = MagicMock()
        mock_bind.dialect.name = "postgresql"
        mock_session.bind = mock_bind

        with patch("backend.services.queue_manager.get_active_manual_jobs_count_sync", return_value=0), \
             patch("backend.services.queue_manager.update_pending_queue_positions_sync"):

            dispatch_next_queued_manual_jobs_sync(mock_session)

            mock_query.with_for_update.assert_called_once_with(skip_locked=True)

    def test_dispatch_does_not_apply_with_for_update_on_sqlite_dialect(self):
        """When connected to SQLite, with_for_update is NOT applied."""
        mock_session = MagicMock()
        mock_query = MagicMock()
        mock_session.query.return_value = mock_query
        mock_query.filter.return_value = mock_query
        mock_query.order_by.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.all.return_value = []

        mock_bind = MagicMock()
        mock_bind.dialect.name = "sqlite"
        mock_session.bind = mock_bind

        with patch("backend.services.queue_manager.get_active_manual_jobs_count_sync", return_value=0), \
             patch("backend.services.queue_manager.update_pending_queue_positions_sync"):

            dispatch_next_queued_manual_jobs_sync(mock_session)

            mock_query.with_for_update.assert_not_called()

    def test_dispatch_resilient_to_dialect_inspection_exception(self):
        """If bind inspection raises an unexpected exception, dispatch recovers gracefully without crashing."""
        mock_session = MagicMock()
        mock_query = MagicMock()
        mock_session.query.return_value = mock_query
        mock_query.filter.return_value = mock_query
        mock_query.order_by.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.all.return_value = []

        # Bind property raises exception
        type(mock_session).bind = MagicMock(side_effect=RuntimeError("Dialect probe failed"))

        with patch("backend.services.queue_manager.get_active_manual_jobs_count_sync", return_value=0), \
             patch("backend.services.queue_manager.update_pending_queue_positions_sync"):

            # Should not raise exception
            dispatched = dispatch_next_queued_manual_jobs_sync(mock_session)
            assert dispatched == 0
            mock_query.with_for_update.assert_not_called()
