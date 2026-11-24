"""
Unit and integration tests for Instagram Publisher and API Routes (Milestone 4).
Tests 2-step Meta container creation, status polling, live publishing, and FastAPI routes.
"""

import json
import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.config import settings
from backend.main import app
from backend.models.database import engine
from backend.models.models import Clip, InstagramAccount, InstagramPost, InstagramPostStatus


@pytest.fixture(autouse=True)
async def cleanup_db_pool():
    yield
    await engine.dispose()
from backend.services.instagram_publisher import (
    check_publishing_quota,
    create_reels_container,
    execute_instagram_publish_flow,
    fetch_media_permalink,
    get_decrypted_access_token,
    poll_container_status,
    publish_container,
)


@pytest.fixture
def mock_instagram_account():
    return InstagramAccount(
        id=str(uuid.uuid4()),
        ig_user_id="17841400011223344",
        fb_page_id="100998877665544",
        username="clipforge_official",
        account_name="ClipForge Automation",
        encrypted_access_token="mock_access_token_12345",
        is_active=True,
        is_test=True,
    )


@pytest.fixture
def mock_clip():
    return Clip(
        id=str(uuid.uuid4()),
        video_id=str(uuid.uuid4()),
        title="Epic GTA 6 Moment",
        description="High speed drift and explosive escape",
        start_time=10.0,
        end_time=35.0,
        duration=25.0,
        output_path="outputs/test_video/clips/clip_1/final.mp4",
        thumbnail_path="outputs/test_video/clips/clip_1/thumb.jpg",
    )


@pytest.mark.asyncio
async def test_get_decrypted_access_token(mock_instagram_account):
    token = get_decrypted_access_token(mock_instagram_account)
    assert token == "mock_access_token_12345"


@pytest.mark.asyncio
async def test_create_reels_container_mock(mock_instagram_account):
    creation_id = await create_reels_container(
        ig_user_id=mock_instagram_account.ig_user_id,
        access_token="mock_token",
        video_url="http://localhost:8000/api/media/staging/123",
        caption="Bro really thought he could escape 💀",
    )
    assert creation_id.startswith("mock_container_")


@pytest.mark.asyncio
async def test_poll_container_status_mock():
    status = await poll_container_status(
        container_id="mock_container_abc",
        access_token="mock_token",
        timeout_sec=5,
    )
    assert status == "FINISHED"


@pytest.mark.asyncio
async def test_publish_container_mock(mock_instagram_account):
    res = await publish_container(
        ig_user_id=mock_instagram_account.ig_user_id,
        access_token="mock_token",
        creation_id="mock_container_abc",
    )
    assert "id" in res
    assert "permalink" in res
    assert "instagram.com/reel" in res["permalink"]


@pytest.mark.asyncio
async def test_check_publishing_quota():
    quota = await check_publishing_quota(
        ig_user_id="17841400011223344",
        access_token="mock_token",
    )
    assert quota["quota_total"] == 100
    assert quota["quota_usage"] >= 0


@pytest.mark.asyncio
async def test_api_connect_and_list_accounts():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Connect new account
        payload = {
            "ig_user_id": f"ig_{uuid.uuid4().hex[:8]}",
            "fb_page_id": "fb_page_123",
            "username": f"user_{uuid.uuid4().hex[:6]}",
            "access_token": "mock_token_abc",
            "account_name": "Test Account",
            "is_test": True,
        }
        res = await client.post("/api/instagram/accounts/connect", json=payload)
        assert res.status_code == 201
        data = res.json()
        assert data["ig_user_id"] == payload["ig_user_id"]
        assert data["username"] == payload["username"]

        # List accounts
        list_res = await client.get("/api/instagram/accounts")
        assert list_res.status_code == 200
        accounts = list_res.json()
        assert len(accounts) >= 1
        found = any(a["ig_user_id"] == payload["ig_user_id"] for a in accounts)
        assert found


@pytest.mark.asyncio
async def test_api_preview_seo_missing_clip():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post("/api/instagram/preview-seo/non_existent_clip")
        assert res.status_code == 404
