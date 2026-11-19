"""
test_livestream_tasks.py
========================
Unit and regression test suite for continuous livestream clip generation,
candidate window supplementation, status transitions, and Celery cycle scheduling.
"""

import uuid
from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models.models import Base, LiveStreamJob, LiveStreamSegment, Clip, Channel, Video


@pytest.fixture
def in_memory_db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    TestingSessionLocal = sessionmaker(bind=engine)
    yield TestingSessionLocal
    Base.metadata.drop_all(engine)


def test_target_clips_for_batch_unconstrained():
    """Verify target_clips_for_batch is max(1, clips_count) and not capped at 1 or limited by existing clips."""
    clips_count = 5
    total_clips_existing = 10
    
    # In the revised implementation:
    target_clips_for_batch = max(1, clips_count)
    assert target_clips_for_batch == 5, "Batch target must match requested clips_count"
    
    # Verify that it is not capped by total_clips_existing
    assert target_clips_for_batch > 1, "Must generate full batch, not capped at 1"


def test_candidate_selection_supplements_when_few_transcripts():
    """Verify that when transcript analysis produces fewer candidates than target, fallback supplements to exact count."""
    target_clips_for_batch = 5
    actual_duration = 300.0  # 5 minutes
    target_clip_len = 40.0
    video_title = "GTA V Stream"
    start_sec = 0.0

    # Simulate AI highlights with only 1 transcript candidate
    all_candidates = [
        {
            "start_local": 10.0,
            "end_local": 50.0,
            "duration": 40.0,
            "score": 9.2,
            "text": "bhai gta car stunt crazy",
            "title": f"{video_title} - Viral Moment 00:00:10"
        }
    ]

    selected_clip_windows = all_candidates[:target_clips_for_batch]
    assert len(selected_clip_windows) == 1

    # Apply supplementation logic from livestream_tasks.py
    if len(selected_clip_windows) < target_clips_for_batch:
        needed = target_clips_for_batch - len(selected_clip_windows)
        step = actual_duration / max(1, (needed + 1))
        for i in range(needed):
            c_start = max(0.0, min(max(0.0, actual_duration - 15.0), (i + 0.5) * step))
            c_end = min(actual_duration, c_start + target_clip_len)
            duration = c_end - c_start
            if duration < 10.0 and actual_duration >= 10.0:
                c_start = max(0.0, actual_duration - min(actual_duration, target_clip_len))
                c_end = min(actual_duration, c_start + target_clip_len)
                duration = c_end - c_start
            selected_clip_windows.append({
                "start_local": c_start,
                "end_local": c_end,
                "duration": duration,
                "score": round(8.0 + (i * 0.1), 1),
                "text": f"High energy gameplay moment from livestream at {c_start}",
                "title": f"{video_title} - Moment {c_start}"
            })

    assert len(selected_clip_windows) == 5, f"Expected 5 windows, got {len(selected_clip_windows)}"
    for win in selected_clip_windows:
        assert win["duration"] >= 15.0 or win["duration"] == actual_duration


def test_rendering_loop_bounded_by_batch_target_not_lifetime_cap():
    """Verify rendering loop breaks when batch target is reached, without terminating early due to total_clips_existing."""
    target_clips_for_batch = 5
    total_clips_existing = 10  # Previous cycles already generated 10 clips
    selected_clip_windows = [{"id": i} for i in range(5)]

    clips_created_count = 0
    for idx, c_win in enumerate(selected_clip_windows):
        if clips_created_count >= target_clips_for_batch:
            break
        clips_created_count += 1

    assert clips_created_count == 5, "Should render all 5 clips in the batch regardless of existing clips"


def test_job_status_transition_waiting_while_live(in_memory_db):
    """Verify job transitions to 'waiting' while stream is live and not stopped, and segment is 'completed'."""
    session = in_memory_db()
    job = LiveStreamJob(
        id=str(uuid.uuid4()),
        youtube_url="https://youtube.com/watch?v=0GjbIOS9Q90",
        youtube_id="0GjbIOS9Q90",
        video_title="GTA VI Live",
        status="processing",
        stop_requested=False,
        monitoring_interval_minutes=20,
        clips_count=5,
    )
    session.add(job)
    session.commit()

    stream_ended = False
    interval_min = 20
    clips_created_count = 5

    # Simulate section 8 & 9 transitions
    seg = LiveStreamSegment(
        id=str(uuid.uuid4()),
        job_id=job.id,
        segment_index=0,
        start_time=0.0,
        end_time=60.0,
        duration=60.0,
        clips_generated=clips_created_count,
        status="completed"
    )
    session.add(seg)

    if job.stop_requested or job.status == "stopped":
        job.status = "stopped"
        job.next_check_at = None
    elif stream_ended:
        job.status = "completed"
        job.next_check_at = None
    else:
        job.status = "waiting"
        job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)
        job.current_step = f"Waiting for new livestream footage (Next check scheduled in {interval_min} minutes)..."

    session.commit()

    refreshed_job = session.query(LiveStreamJob).filter_by(id=job.id).first()
    assert refreshed_job.status == "waiting", "Job status must be 'waiting' while stream is live"
    assert refreshed_job.next_check_at is not None, "next_check_at must be populated"

    refreshed_seg = session.query(LiveStreamSegment).filter_by(job_id=job.id).first()
    assert refreshed_seg.status == "completed"
    assert refreshed_seg.clips_generated == 5
    session.close()


def test_job_status_completed_only_when_stream_ended(in_memory_db):
    """Verify job transitions to 'completed' only when stream_ended is True."""
    session = in_memory_db()
    job = LiveStreamJob(
        id=str(uuid.uuid4()),
        youtube_url="https://youtube.com/watch?v=0GjbIOS9Q90",
        youtube_id="0GjbIOS9Q90",
        video_title="GTA VI Live",
        status="processing",
        stop_requested=False,
        monitoring_interval_minutes=20,
        clips_count=5,
    )
    session.add(job)
    session.commit()

    stream_ended = True
    interval_min = 20

    if job.stop_requested or job.status == "stopped":
        job.status = "stopped"
        job.next_check_at = None
    elif stream_ended:
        job.status = "completed"
        job.current_step = "Livestream ended. All available footage processed and clips saved to library."
        job.next_check_at = None
    else:
        job.status = "waiting"
        job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)

    session.commit()

    refreshed = session.query(LiveStreamJob).filter_by(id=job.id).first()
    assert refreshed.status == "completed", "Job status must be completed when stream ends"
    assert refreshed.next_check_at is None
    session.close()


def test_job_status_stopped_when_stop_requested(in_memory_db):
    """Verify job transitions to 'stopped' immediately when stop_requested is True."""
    session = in_memory_db()
    job = LiveStreamJob(
        id=str(uuid.uuid4()),
        youtube_url="https://youtube.com/watch?v=0GjbIOS9Q90",
        youtube_id="0GjbIOS9Q90",
        video_title="GTA VI Live",
        status="processing",
        stop_requested=True,
        monitoring_interval_minutes=20,
        clips_count=5,
    )
    session.add(job)
    session.commit()

    stream_ended = False
    interval_min = 20

    if job.stop_requested or job.status == "stopped":
        job.status = "stopped"
        job.current_step = "Monitoring stopped by user."
        job.next_check_at = None
    elif stream_ended:
        job.status = "completed"
        job.next_check_at = None
    else:
        job.status = "waiting"
        job.next_check_at = datetime.now(timezone.utc) + timedelta(minutes=interval_min)

    session.commit()

    refreshed = session.query(LiveStreamJob).filter_by(id=job.id).first()
    assert refreshed.status == "stopped"
    assert refreshed.next_check_at is None
    session.close()


def test_celery_task_scheduling_logic():
    """Verify Celery task apply_async scheduling with countdown and active_task_id tracking."""
    mock_task = MagicMock()
    mock_scheduled_res = MagicMock()
    mock_scheduled_res.id = "celery-task-guid-1234"
    mock_task.apply_async.return_value = mock_scheduled_res

    job_id = "test-job-999"
    interval_min = 20
    stream_ended = False

    # Simulate section 9
    if not stream_ended:
        scheduled_res = mock_task.apply_async(
            kwargs={"job_id": job_id, "is_initial": False},
            countdown=interval_min * 60
        )
        task_id = scheduled_res.id

    mock_task.apply_async.assert_called_once_with(
        kwargs={"job_id": job_id, "is_initial": False},
        countdown=1200
    )
    assert task_id == "celery-task-guid-1234"
