"""
test_livestream_validation_strictness.py
========================================
Validates that the Live Streaming pipeline strictly enforces live-stream-only inputs.
Standard uploaded videos, ended broadcasts (was_live), and upcoming broadcasts are rejected
with descriptive guidance directing users to the Video Studio.
"""

import pytest
from unittest.mock import AsyncMock, patch
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from backend.main import app
from backend.models.models import Base, LiveStreamJob
from backend.services.livestream_service import validate_livestream


@pytest.fixture
async def async_db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    AsyncSessionTesting = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with AsyncSessionTesting() as session:
        yield session
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


# ── 1. Unit Tests for validate_livestream service ─────────────────────────────

@pytest.mark.asyncio
async def test_validate_livestream_rejects_standard_normal_video(async_db):
    """A regular static YouTube video (not_live) must be rejected with valid=False, 422."""
    normal_meta = {
        "valid": True,
        "youtube_id": "normal_vid12",
        "title": "Standard Uploaded Video",
        "thumbnail_url": "https://img.youtube.com/vi/normal_vid12/hqdefault.jpg",
        "channel_name": "Standard Creator",
        "channel_id": "UC_normal_123",
        "is_live": False,
        "live_status": "not_live",
        "duration": 600.0,
    }

    with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=normal_meta)):
        res = await validate_livestream("https://www.youtube.com/watch?v=normal_vid12", async_db)

    assert res["valid"] is False
    assert res["status_code"] == 422
    assert "standard uploaded video" in res["error"].lower()
    assert "video studio" in res["error"].lower()


@pytest.mark.asyncio
async def test_validate_livestream_rejects_ended_stream(async_db):
    """An ended/archived livestream (was_live) must be rejected with valid=False, 422."""
    ended_meta = {
        "valid": True,
        "youtube_id": "ended_stream1",
        "title": "Past GTA Stream (Ended)",
        "thumbnail_url": "https://img.youtube.com/vi/ended_stream1/hqdefault.jpg",
        "channel_name": "Streamer",
        "channel_id": "UC_streamer_123",
        "is_live": False,
        "live_status": "was_live",
        "duration": 7200.0,
    }

    with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=ended_meta)):
        res = await validate_livestream("https://www.youtube.com/watch?v=ended_stream1", async_db)

    assert res["valid"] is False
    assert res["status_code"] == 422
    assert "already ended" in res["error"].lower()


@pytest.mark.asyncio
async def test_validate_livestream_rejects_upcoming_stream(async_db):
    """An upcoming scheduled broadcast (is_upcoming) must be rejected with valid=False, 422."""
    upcoming_meta = {
        "valid": True,
        "youtube_id": "upcoming_vid1",
        "title": "GTA VI Stream Starting Tomorrow",
        "thumbnail_url": "https://img.youtube.com/vi/upcoming_vid1/hqdefault.jpg",
        "channel_name": "Streamer",
        "channel_id": "UC_streamer_123",
        "is_live": False,
        "live_status": "is_upcoming",
        "duration": 0.0,
    }

    with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=upcoming_meta)):
        res = await validate_livestream("https://www.youtube.com/watch?v=upcoming_vid1", async_db)

    assert res["valid"] is False
    assert res["status_code"] == 422
    assert "not started broadcasting yet" in res["error"].lower()


@pytest.mark.asyncio
async def test_validate_livestream_accepts_active_live_stream(async_db):
    """An active live broadcast (is_live=True, live_status='is_live') must be accepted."""
    active_meta = {
        "valid": True,
        "youtube_id": "active_live01",
        "title": "PLAYING GTA 6 RIGHT NOW LIVE",
        "thumbnail_url": "https://img.youtube.com/vi/active_live01/hqdefault.jpg",
        "channel_name": "IShowSpeed",
        "channel_id": "UC_speed_123",
        "is_live": True,
        "live_status": "is_live",
        "duration": 3600.0,
    }

    with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=active_meta)):
        res = await validate_livestream("https://www.youtube.com/watch?v=active_live01", async_db)

    assert res["valid"] is True
    assert res["is_live"] is True
    assert res["live_status"] == "is_live"
    assert "ready for automatic clip monitoring" in res["message"].lower()


# ── 2. FastAPI Endpoint Integration Tests ─────────────────────────────────────

@pytest.mark.asyncio
async def test_api_livestream_validate_endpoint_rejects_normal_video(async_db):
    """POST /api/livestream/validate must return HTTP 422 when a normal video URL is submitted."""
    from backend.models.database import get_db

    normal_meta = {
        "valid": True,
        "youtube_id": "std_video_999",
        "title": "Standard Review Video",
        "thumbnail_url": "https://img.youtube.com/vi/std_video_999/hqdefault.jpg",
        "channel_name": "Tech Reviewer",
        "channel_id": "UC_tech_999",
        "is_live": False,
        "live_status": "not_live",
        "duration": 900.0,
    }

    async def override_get_db():
        yield async_db

    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=normal_meta)):
                resp = await client.post("/api/livestream/validate", json={"url": "https://www.youtube.com/watch?v=std_video_999"})
                assert resp.status_code == 422
                assert "standard uploaded video" in resp.json()["detail"].lower()
    finally:
        app.dependency_overrides.pop(get_db, None)


@pytest.mark.asyncio
async def test_api_livestream_start_endpoint_rejects_normal_video(async_db):
    """POST /api/livestream/start must reject non-live videos with HTTP 422."""
    from backend.models.database import get_db

    normal_meta = {
        "valid": True,
        "youtube_id": "std_video_888",
        "title": "Standard Upload",
        "thumbnail_url": "https://img.youtube.com/vi/std_video_888/hqdefault.jpg",
        "channel_name": "Creator",
        "channel_id": "UC_creator",
        "is_live": False,
        "live_status": "not_live",
        "duration": 500.0,
    }

    async def override_get_db():
        yield async_db

    app.dependency_overrides[get_db] = override_get_db
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            with patch("backend.services.livestream_service.get_livestream_metadata", new=AsyncMock(return_value=normal_meta)):
                resp = await client.post("/api/livestream/start", json={
                    "youtube_url": "https://www.youtube.com/watch?v=std_video_888",
                    "clip_count": 10,
                    "clip_generation_mode": "ai_highlights",
                })
                assert resp.status_code == 422
                assert "standard uploaded video" in resp.json()["detail"].lower()
    finally:
        app.dependency_overrides.pop(get_db, None)
