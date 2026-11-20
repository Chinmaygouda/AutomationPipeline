"""
Unit tests for the Delete-and-Replace republishing workflow.
Verifies:
1. delete_video in publisher.py deletes old videos and handles 404 gracefully.
2. resume_grace_period allows already-published clips to be re-queued and passes old_youtube_id to Celery.
3. publish_now supports replacement publishing and passes old_youtube_id to Celery.
4. _publish_single_target_task calls delete_video before uploading the replacement video.
"""
import uuid
from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch
import pytest

from backend.models.database import SyncSessionLocal, sync_engine
from backend.models.models import Base, Clip, Channel, PublishTarget, PublishStatus, VideoTrackingQueue
from backend.services.publisher import delete_video


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=sync_engine)
    yield


def test_delete_video_test_mode(monkeypatch):
    """delete_video in test mode safely simulates deletion and returns True."""
    from backend.core.config import settings
    monkeypatch.setattr(settings, "PUBLISH_MODE", "test")
    res = delete_video("yt_old_12345", channel_id="UC_test")
    assert res is True


def test_delete_video_empty_id():
    """delete_video with empty or invalid ID returns False without crashing."""
    assert delete_video("") is False
    assert delete_video(None) is False
    assert delete_video("   ") is False


def test_delete_video_api_success(monkeypatch):
    """delete_video calls youtube.videos().delete and returns True on success."""
    from backend.core.config import settings
    monkeypatch.setattr(settings, "PUBLISH_MODE", "prod")

    mock_client = MagicMock()
    mock_delete = MagicMock()
    mock_client.videos.return_value.delete.return_value = mock_delete
    mock_delete.execute.return_value = None

    with patch("backend.services.publisher.get_youtube_client", return_value=mock_client):
        res = delete_video("yt_vid_999", channel_id="UC_dest_channel")
        assert res is True
        mock_client.videos.return_value.delete.assert_called_once_with(id="yt_vid_999")
        mock_delete.execute.assert_called_once()


def test_delete_video_handles_404(monkeypatch):
    """delete_video treats 404 / videoNotFound as successful deletion (already gone)."""
    from backend.core.config import settings
    monkeypatch.setattr(settings, "PUBLISH_MODE", "prod")

    mock_client = MagicMock()
    mock_delete = MagicMock()
    mock_client.videos.return_value.delete.return_value = mock_delete
    mock_delete.execute.side_effect = Exception("HttpError 404: videoNotFound")

    with patch("backend.services.publisher.get_youtube_client", return_value=mock_client):
        res = delete_video("yt_vid_404", channel_id="UC_dest_channel")
        assert res is True


def test_resume_grace_period_for_published_clip():
    """
    resume_grace_period must not raise HTTP 400 for already-published clips.
    It transitions clip to queued/grace_period and dispatches Celery task with old_youtube_id.
    """
    import asyncio
    from backend.api.routes.publish import resume_grace_period
    from backend.models.database import AsyncSessionLocal

    clip_id = str(uuid.uuid4())
    ch_id = str(uuid.uuid4())
    old_yt_id = "yt_published_previous_111"

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=f"UC_{uuid.uuid4().hex[:12]}",
            channel_name="Test Dest",
            channel_url=f"https://youtube.com/channel/{ch_id}",
            is_destination=True,
            is_active=True,
            is_test=True,
        )
        session.add(ch)

        clip = Clip(
            id=clip_id,
            video_id=str(uuid.uuid4()),
            title="Published Clip",
            duration=45.0,
            start_time=0.0,
            end_time=45.0,
            publish_status=PublishStatus.PUBLISHED.value,
            publish_stage="published",
            youtube_short_id=old_yt_id,
            publish_destination_id=ch_id,
            output_path="/tmp/fake_clip.mp4",
        )
        session.add(clip)

        pt = PublishTarget(
            id=str(uuid.uuid4()),
            clip_id=clip_id,
            destination_id=ch_id,
            status="completed",
            publish_stage="published",
            youtube_video_id=old_yt_id,
        )
        session.add(pt)
        session.commit()

    dispatched_kwargs = {}

    def mock_apply_async(*args, **kwargs):
        nonlocal dispatched_kwargs
        dispatched_kwargs = kwargs.get("kwargs", {})
        mock_res = MagicMock()
        mock_res.id = "mock_celery_task_123"
        return mock_res

    async def run_test():
        async with AsyncSessionLocal() as db:
            with patch("backend.tasks.clip_tasks.publish_clip_task.apply_async", side_effect=mock_apply_async):
                res = await resume_grace_period(clip_id=clip_id, db=db)
                assert res["status"] == "grace_period"
                assert res["clip_id"] == clip_id

    asyncio.run(run_test())

    # Verify Celery dispatch received old_youtube_id and force=True
    assert dispatched_kwargs.get("old_youtube_id") == old_yt_id
    assert dispatched_kwargs.get("force") is True

    # Verify DB state in sync session
    with SyncSessionLocal() as session:
        c = session.query(Clip).filter_by(id=clip_id).first()
        assert c.publish_status == PublishStatus.QUEUED.value
        assert c.publish_stage == "grace_period"
        assert c.grace_period_expires_at is not None

        t = session.query(PublishTarget).filter_by(clip_id=clip_id).first()
        assert t.status == "queued"
        assert t.publish_stage == "grace_period"
        assert t.publish_task_id == "mock_celery_task_123"


def test_publish_single_target_deletes_old_video():
    """
    _publish_single_target_task invokes delete_video(old_youtube_id) before calling upload_short.
    """
    from backend.tasks.clip_tasks import _publish_single_target_task
    import tempfile

    clip_id = str(uuid.uuid4())
    ch_id = str(uuid.uuid4())
    target_id = str(uuid.uuid4())
    yt_ch_id = f"UC_{uuid.uuid4().hex[:12]}"
    old_yt_id = "yt_to_be_replaced_888"

    # Create dummy video file on disk
    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
        f.write(b"dummy video content")
        dummy_path = f.name

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=yt_ch_id,
            channel_name="Replacement Target Channel",
            channel_url=f"https://youtube.com/channel/{yt_ch_id}",
            is_destination=True,
            is_active=True,
            is_test=True,
        )
        session.add(ch)

        clip = Clip(
            id=clip_id,
            video_id=str(uuid.uuid4()),
            title="Updated Title Clip",
            duration=30.0,
            start_time=0.0,
            end_time=30.0,
            publish_status=PublishStatus.QUEUED.value,
            publish_stage="grace_period",
            youtube_short_id=old_yt_id,
            publish_destination_id=ch_id,
            output_path=dummy_path,
        )
        session.add(clip)

        pt = PublishTarget(
            id=target_id,
            clip_id=clip_id,
            destination_id=ch_id,
            status="queued",
            publish_stage="grace_period",
            youtube_video_id=old_yt_id,
        )
        session.add(pt)

        # Add tracking row to verify cleanup
        session.add(VideoTrackingQueue(
            id=str(uuid.uuid4()),
            clip_id=clip_id,
            youtube_video_id=old_yt_id,
            uploaded_at=datetime.now(timezone.utc),
            next_check_at=datetime.now(timezone.utc) + timedelta(hours=2),
            status="active"
        ))
        session.commit()

    deleted_vids = []
    def mock_delete_video(vid, channel_id=None):
        deleted_vids.append((vid, channel_id))
        return True

    new_yt_id = "yt_new_replacement_999"
    def mock_upload_short(*args, **kwargs):
        return {
            "id": new_yt_id,
            "url": f"https://youtube.com/shorts/{new_yt_id}",
            "privacy": "private",
            "privacy_confirmed": True,
        }

    mock_self = MagicMock()
    with patch("backend.services.publisher.delete_video", side_effect=mock_delete_video), \
         patch("backend.services.publisher.upload_short", side_effect=mock_upload_short), \
         patch("backend.services.publisher.check_channel_authorization", return_value=True), \
         patch("backend.services.publishing_cadence.check_and_reserve_destination_cadence", return_value=0.0):

        res = _publish_single_target_task(
            self=mock_self,
            task_context=mock_self,
            clip_id=clip_id,
            target_id=target_id,
            channel_id=ch_id,
            force=True,
            old_youtube_id=old_yt_id,
        )

    # Verify old video was deleted
    assert len(deleted_vids) == 1
    assert deleted_vids[0][0] == old_yt_id
    assert deleted_vids[0][1] == yt_ch_id

    # Verify new video ID was stored in DB
    with SyncSessionLocal() as session:
        t = session.query(PublishTarget).filter_by(id=target_id).first()
        assert t.youtube_video_id == new_yt_id
        assert t.status == "completed"
        assert t.publish_stage == "published"

        c = session.query(Clip).filter_by(id=clip_id).first()
        assert c.youtube_short_id == new_yt_id
        assert c.publish_status == PublishStatus.PUBLISHED.value

        # Verify old video tracking row was cleaned up
        old_track = session.query(VideoTrackingQueue).filter_by(youtube_video_id=old_yt_id).first()
        assert old_track is None
        new_track = session.query(VideoTrackingQueue).filter_by(youtube_video_id=new_yt_id).first()
        assert new_track is not None


def test_publish_now_replaces_published_clip():
    """
    publish_now with force=True or updated title republishes an already-published clip
    and forwards old_youtube_id to Celery publish_clip_task.
    """
    import asyncio
    import tempfile
    from backend.api.routes.publish import publish_now, PublishRequest
    from backend.models.database import AsyncSessionLocal
    from fastapi import Response

    clip_id = str(uuid.uuid4())
    ch_id = str(uuid.uuid4())
    old_yt_id = "yt_to_replace_immediately_777"
    yt_ch_id = f"UC_{uuid.uuid4().hex[:12]}"

    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
        f.write(b"content")
        dummy_path = f.name

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=yt_ch_id,
            channel_name="Immediate Channel",
            channel_url=f"https://youtube.com/channel/{yt_ch_id}",
            is_destination=True,
            is_active=True,
            is_test=True,
        )
        session.add(ch)

        clip = Clip(
            id=clip_id,
            video_id=str(uuid.uuid4()),
            title="Old Published Title",
            duration=30.0,
            start_time=0.0,
            end_time=30.0,
            publish_status=PublishStatus.PUBLISHED.value,
            publish_stage="published",
            youtube_short_id=old_yt_id,
            publish_destination_id=ch_id,
            output_path=dummy_path,
        )
        session.add(clip)

        pt = PublishTarget(
            id=str(uuid.uuid4()),
            clip_id=clip_id,
            destination_id=ch_id,
            status="completed",
            publish_stage="published",
            youtube_video_id=old_yt_id,
        )
        session.add(pt)
        session.commit()

    dispatched_kwargs = {}
    def mock_apply_async(*args, **kwargs):
        nonlocal dispatched_kwargs
        dispatched_kwargs = kwargs.get("kwargs", {})
        res = MagicMock()
        res.id = "mock_celery_task_immediate"
        return res

    async def run_test():
        async with AsyncSessionLocal() as db:
            with patch("backend.tasks.clip_tasks.publish_clip_task.apply_async", side_effect=mock_apply_async), \
                 patch("backend.api.routes.publish._validate_active_destinations", return_value=[ch]):
                req = PublishRequest(
                    clip_id=clip_id,
                    title="Brand New Updated Title",
                    force=True,
                    destination_channel_id=ch_id,
                )
                resp = Response()
                res = await publish_now(body=req, response=resp, db=db)
                assert res["status"] == "queued"

    asyncio.run(run_test())

    # Verify old_youtube_id was captured and forwarded to Celery
    assert dispatched_kwargs.get("old_youtube_id") == old_yt_id
    assert dispatched_kwargs.get("force") is True

