import pytest
import uuid
from datetime import datetime, timezone, timedelta
from unittest.mock import patch, MagicMock
from httpx import AsyncClient, ASGITransport

from backend.main import app
from backend.models.database import SyncSessionLocal, get_db
from backend.models.models import Clip, Channel, PublishTarget, PublishStatus
from backend.tasks.clip_tasks import _publish_single_target_task


@pytest.fixture
def sample_clip_and_target():
    with SyncSessionLocal() as session:
        ch_id = f"test_ch_{uuid.uuid4().hex[:8]}"
        ch = Channel(
            id=ch_id,
            youtube_channel_id=f"UC_{uuid.uuid4().hex[:12]}",
            channel_name="Test Gamer Channel",
            channel_url=f"https://youtube.com/channel/{ch_id}",
            default_caption_style="cyber_neon",
            is_active=True,
            is_destination=True,
        )
        session.add(ch)

        clip_id = f"test_clip_{uuid.uuid4().hex[:8]}"
        c = Clip(
            id=clip_id,
            video_id=f"vid_{uuid.uuid4().hex[:6]}",
            title="Crazy Moment In Los Santos #Shorts",
            description="Best action clip captured live",
            start_time=0.0,
            end_time=30.0,
            duration=30.0,
            caption_style="cyber_neon",
            publish_status=PublishStatus.QUEUED.value,
            publish_stage="grace_period",
            grace_period_expires_at=datetime.now(timezone.utc) + timedelta(seconds=10),
        )
        session.add(c)

        pt_id = f"test_pt_{uuid.uuid4().hex[:8]}"
        pt = PublishTarget(
            id=pt_id,
            clip_id=clip_id,
            destination_id=ch_id,
            status="queued",
            publish_stage="grace_period",
            grace_period_expires_at=datetime.now(timezone.utc) + timedelta(seconds=10),
            idempotency_key=f"idemp_{clip_id[:6]}_{ch_id[:6]}",
            privacy="private",
        )
        session.add(pt)
        session.commit()

        yield clip_id, pt_id, ch_id

        # Teardown
        session.query(PublishTarget).filter_by(id=pt_id).delete()
        session.query(Clip).filter_by(id=clip_id).delete()
        session.query(Channel).filter_by(id=ch_id).delete()
        session.commit()


@pytest.mark.asyncio
async def test_pause_and_resume_grace_period(sample_clip_and_target):
    clip_id, pt_id, ch_id = sample_clip_and_target

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Pause grace period
        pause_resp = await ac.post(f"/api/publish/pause-grace-period/{clip_id}")
        assert pause_resp.status_code == 200
        pause_data = pause_resp.json()
        assert pause_data["status"] == "paused_for_edit"

        with SyncSessionLocal() as session:
            c = session.query(Clip).filter_by(id=clip_id).first()
            assert c.publish_status == PublishStatus.DRAFT.value
            assert c.publish_stage == "paused_for_edit"
            assert c.grace_period_expires_at is None

            pt = session.query(PublishTarget).filter_by(id=pt_id).first()
            assert pt.status == "pending"
            assert pt.publish_stage == "paused_for_edit"

        # 2. Update metadata & caption style
        update_resp = await ac.patch(
            f"/api/clips/{clip_id}",
            json={
                "title": "Modified Hook Title 😱 #Shorts",
                "caption_style": "mrbeast",
                "transcript_segment": "Overridden transcript segment words",
            }
        )
        assert update_resp.status_code == 200

        with SyncSessionLocal() as session:
            c = session.query(Clip).filter_by(id=clip_id).first()
            assert c.title == "Modified Hook Title 😱 #Shorts"
            assert c.caption_style == "mrbeast"
            assert c.transcript_segment == "Overridden transcript segment words"

        # 3. Resume grace period
        with patch("backend.tasks.clip_tasks.publish_clip_task.apply_async") as mock_apply:
            mock_apply.return_value = MagicMock(id="celery_task_resume_123")
            resume_resp = await ac.post(f"/api/publish/resume-grace-period/{clip_id}")
            assert resume_resp.status_code == 200
            resume_data = resume_resp.json()
            assert resume_data["status"] == "grace_period"
            assert resume_data["countdown_sec"] == 10

            with SyncSessionLocal() as session:
                c = session.query(Clip).filter_by(id=clip_id).first()
                assert c.publish_status == PublishStatus.QUEUED.value
                assert c.publish_stage == "grace_period"
                assert c.grace_period_expires_at is not None

                pt = session.query(PublishTarget).filter_by(id=pt_id).first()
                assert pt.status == "queued"
                assert pt.publish_stage == "grace_period"
                assert pt.publish_task_id == "celery_task_resume_123"


def test_publish_task_halts_when_paused_for_edit(sample_clip_and_target):
    clip_id, pt_id, _ = sample_clip_and_target

    with SyncSessionLocal() as session:
        pt = session.query(PublishTarget).filter_by(id=pt_id).first()
        pt.publish_stage = "paused_for_edit"
        pt.status = "pending"
        c = session.query(Clip).filter_by(id=clip_id).first()
        c.publish_status = PublishStatus.DRAFT.value
        c.publish_stage = "paused_for_edit"
        session.commit()

    mock_task = MagicMock()
    result = _publish_single_target_task(
        self=mock_task,
        task_context=mock_task,
        clip_id=clip_id,
        target_id=pt_id,
    )
    assert result["status"] == "paused_for_edit"


def test_publish_task_reschedules_while_in_grace_period(sample_clip_and_target):
    clip_id, pt_id, _ = sample_clip_and_target

    # Set grace period to 8 seconds in future
    with SyncSessionLocal() as session:
        pt = session.query(PublishTarget).filter_by(id=pt_id).first()
        pt.publish_stage = "grace_period"
        pt.status = "queued"
        pt.grace_period_expires_at = datetime.now(timezone.utc) + timedelta(seconds=8)
        c = session.query(Clip).filter_by(id=clip_id).first()
        c.publish_status = PublishStatus.QUEUED.value
        c.publish_stage = "grace_period"
        c.grace_period_expires_at = pt.grace_period_expires_at
        session.commit()
        pt.publish_stage = "grace_period"
        pt.status = "grace_period"
        pt.grace_period_expires_at = datetime.now(timezone.utc) + timedelta(seconds=8)
        session.commit()

    mock_task = MagicMock()
    mock_task.retry = MagicMock(side_effect=RuntimeError("CeleryRetrySimulated"))

    with pytest.raises(RuntimeError, match="CeleryRetrySimulated"):
        _publish_single_target_task(
            self=mock_task,
            task_context=mock_task,
            clip_id=clip_id,
            target_id=pt_id,
        )

    # Verify retry was called with countdown
    assert mock_task.retry.called
    countdown_called = mock_task.retry.call_args[1].get("countdown")
    assert 5 <= countdown_called <= 10
