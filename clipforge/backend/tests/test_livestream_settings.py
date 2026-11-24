"""
test_livestream_settings.py
===========================
Unit and integration test suite for Live Streaming Studio profile settings persistence (R4),
secondary shape selector persistence (R2), and one-click profile removal (R1).
"""

import json
import uuid
from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.models.database import get_db
from backend.models.models import Base, LiveStreamJob, Video


@pytest.fixture
async def async_test_db():
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    yield session_factory

    app.dependency_overrides.pop(get_db, None)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest.mark.asyncio
async def test_update_livestream_settings_all_fields(async_test_db):
    """Verifies PATCH /api/livestream/{job_id}/settings atomically updates all profile settings."""
    job_id = str(uuid.uuid4())
    async with async_test_db() as session:
        job = LiveStreamJob(
            id=job_id,
            youtube_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            youtube_id="dQw4w9WgXcQ",
            video_title="Rick Astley Live",
            status="waiting",
            monitoring_interval_minutes=20,
            clips_count=10,
            clip_generation_mode="ai_highlights",
            caption_style="hormozi",
            reframe_mode="gaming",
            gaming_layout=json.dumps({
                "mode": "gaming",
                "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
                "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
                "facecam_placement": "top-right",
                "facecam_shape": "squircle",
            }),
        )
        session.add(job)
        await session.commit()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        payload = {
            "monitoring_interval_minutes": 15,
            "clips_count": 5,
            "clip_duration": 45,
            "clip_generation_mode": "equal_split",
            "destination_channel_ids": ["dest_chan_1", "dest_chan_2"],
            "caption_style": "mrbeast",
            "custom_hashtags": "#viral #gaming #shorts",
            "publish_privacy": "public",
            "reframe_mode": "gaming",
            "facecam_shape": "circle",
        }
        res = await ac.patch(f"/api/livestream/{job_id}/settings", json=payload)
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["success"] is True
        assert data["monitoring_interval_minutes"] == 15
        assert data["clips_count"] == 5
        assert data["clip_generation_mode"] == "equal_split"
        assert data["caption_style"] == "mrbeast"
        assert data["custom_hashtags"] == "#viral #gaming #shorts"
        assert data["destination_channel_ids"] == ["dest_chan_1", "dest_chan_2"]
        assert data["reframe_mode"] == "gaming"
        assert data["gaming_layout"]["facecam_shape"] == "circle"
        assert data["gaming_layout"]["clip_duration"] == 45

    # Verify persistence in DB
    async with async_test_db() as session:
        j = await session.get(LiveStreamJob, job_id)
        assert j.monitoring_interval_minutes == 15
        assert j.clips_count == 5
        assert j.clip_generation_mode == "equal_split"
        assert j.caption_style == "mrbeast"
        gl = json.loads(j.gaming_layout)
        assert gl["facecam_shape"] == "circle"
        assert gl["clip_duration"] == 45


@pytest.mark.asyncio
async def test_update_livestream_settings_shapes(async_test_db):
    """Verifies facecam_shape updates between squircle, circle, chamfer, rectangle."""
    job_id = str(uuid.uuid4())
    async with async_test_db() as session:
        job = LiveStreamJob(
            id=job_id,
            youtube_url="https://www.youtube.com/watch?v=test12345",
            youtube_id="test12345",
            video_title="Shape Test Stream",
            status="monitoring",
            reframe_mode="gaming",
        )
        session.add(job)
        await session.commit()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        for shape in ["circle", "chamfer", "rectangle", "squircle"]:
            res = await ac.patch(f"/api/livestream/{job_id}/settings", json={"facecam_shape": shape})
            assert res.status_code == 200
            data = res.json()
            assert data["gaming_layout"]["facecam_shape"] == shape


@pytest.mark.asyncio
async def test_delete_livestream_job_removes_record(async_test_db):
    """Verifies DELETE /api/livestream/{job_id} sets stop_requested and deletes DB record (R1)."""
    job_id = str(uuid.uuid4())
    async with async_test_db() as session:
        job = LiveStreamJob(
            id=job_id,
            youtube_url="https://www.youtube.com/watch?v=to_delete",
            youtube_id="to_delete",
            video_title="Stream to Delete",
            status="monitoring",
            active_task_id="celery_task_123",
        )
        session.add(job)
        await session.commit()

    transport = ASGITransport(app=app)
    with patch("backend.tasks.celery_app.celery_app.control.revoke") as mock_revoke:
        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            res = await ac.delete(f"/api/livestream/{job_id}")
            assert res.status_code == 200
            assert res.json()["success"] is True

        mock_revoke.assert_called_once_with("celery_task_123", terminate=True)

    async with async_test_db() as session:
        j = await session.get(LiveStreamJob, job_id)
        assert j is None


@pytest.mark.asyncio
async def test_livestream_deferred_start_configuring_status(async_test_db):
    """Verifies POST /api/livestream/start with start_immediately=False sets configuring status and does not dispatch Celery task."""
    mock_val = {
        "valid": True,
        "is_live": True,
        "youtube_id": "def12345678",
        "title": "Deferred Stream",
        "channel_name": "Streamer Pro",
        "channel_id": "UC_TEST",
        "thumbnail_url": "https://img.youtube.com/vi/def123/hqdefault.jpg",
        "duration": 7200,
        "live_status": "is_live",
    }
    transport = ASGITransport(app=app)
    with patch("backend.api.routes.livestream.validate_livestream", return_value=mock_val), \
         patch("backend.api.routes.livestream.process_livestream_segment_task.delay") as mock_delay:
        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            res = await ac.post("/api/livestream/start", json={
                "youtube_url": "https://www.youtube.com/watch?v=def12345678",
                "start_immediately": False,
                "clip_count": 5,
            })
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["success"] is True
            assert data["status"] == "configuring"
            assert data["active_task_id"] is None
            mock_delay.assert_not_called()

            # Verify in DB
            async with async_test_db() as session:
                j = await session.get(LiveStreamJob, data["job_id"])
                assert j is not None
                assert j.status == "configuring"
                assert "Configuring profile settings" in j.current_step


@pytest.mark.asyncio
async def test_livestream_layout_update_launches_configuring_job(async_test_db):
    """Verifies PATCH /api/livestream/{job_id}/layout with launch_monitoring=True transitions configuring job to processing."""
    job_id = str(uuid.uuid4())
    async with async_test_db() as session:
        job = LiveStreamJob(
            id=job_id,
            youtube_url="https://www.youtube.com/watch?v=launchtest12",
            youtube_id="launchtest12",
            video_title="Launch Test Stream",
            status="configuring",
            current_step="Profile initialized. Configuring profile settings & video framing...",
            reframe_mode="gaming",
        )
        session.add(job)
        await session.commit()

    mock_task = MagicMock()
    mock_task.id = "celery_launched_task_456"

    transport = ASGITransport(app=app)
    with patch("backend.api.routes.livestream.process_livestream_segment_task.delay", return_value=mock_task) as mock_delay:
        async with AsyncClient(transport=transport, base_url="http://test") as ac:
            payload = {
                "gaming_layout": {
                    "mode": "gaming",
                    "gameplay_roi": {"x": 0.1, "y": 0.0, "width": 0.8, "height": 1.0},
                    "facecam_roi": {"x": 0.7, "y": 0.1, "width": 0.25, "height": 0.25},
                    "facecam_placement": "top-right",
                },
                "reframe_mode": "gaming",
                "launch_monitoring": True,
            }
            res = await ac.patch(f"/api/livestream/{job_id}/layout", json=payload)
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["success"] is True
            assert data["status"] == "processing"
            assert "started" in data["message"].lower()
            mock_delay.assert_called_once_with(job_id=job_id, is_initial=True)

    async with async_test_db() as session:
        j = await session.get(LiveStreamJob, job_id)
        assert j.status == "processing"
        assert j.active_task_id == "celery_launched_task_456"
        assert "Framing confirmed" in j.current_step


