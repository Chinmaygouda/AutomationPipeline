"""
test_channel_category_profile_api.py
======================================
Comprehensive backend test suite for channel processing profiles:
1. Category schema persistence: gaming, podcast, others.
2. Category-specific configuration fields (facecam, framing, hook headings, multi-speaker, composition, clipping patterns).
3. Rejection of invalid category strings (HTTP 422).
4. Rejection of caption_burn_in under freeze invariants (HTTP 422).
5. Channel update (PATCH /api/channels/{id}) category transition.
6. Retrieval of category profile via GET /api/channels/.
"""

import uuid
import pytest
from httpx import ASGITransport, AsyncClient
from unittest.mock import patch, AsyncMock

from backend.main import app
from backend.models.database import SyncSessionLocal, engine
from backend.models.models import Channel, VideoDecision, Job


@pytest.fixture(autouse=True)
async def cleanup_test_channels():
    yield
    await engine.dispose()
    with SyncSessionLocal() as session:
        test_ch_ids = [
            ch[0]
            for ch in session.query(Channel.id)
            .filter(Channel.id.like("test_cat_%"))
            .all()
        ]
        if test_ch_ids:
            session.query(Job).filter(Job.channel_id.in_(test_ch_ids)).delete(
                synchronize_session=False
            )
            session.query(VideoDecision).filter(
                VideoDecision.channel_id.in_(test_ch_ids)
            ).delete(synchronize_session=False)
            session.query(Channel).filter(Channel.id.in_(test_ch_ids)).delete(
                synchronize_session=False
            )
            session.commit()


@pytest.mark.asyncio
async def test_create_channel_with_gaming_category_profile():
    """Verify POST /api/channels/ persists gaming category and gaming sub-configurations."""
    unique_suffix = uuid.uuid4().hex[:8]
    yt_channel_id = f"UC_gaming_{unique_suffix}"
    ch_url = f"https://www.youtube.com/@GamingPro_{unique_suffix}"

    mock_videos = [
        {
            "id": f"vid_game_{unique_suffix}",
            "title": "Epic Gameplay Highlight #1",
            "playlist_channel": "Gaming Pro Channel",
            "playlist_channel_id": yt_channel_id,
            "duration": 600,
        }
    ]

    payload = {
        "channel_url": ch_url,
        "auto_clip": True,
        "auto_publish": False,
        "processing_profile": {
            "category": "gaming",
            "facecam_detection": "dynamic_auto",
            "gameplay_framing": "fill_blur",
            "hook_heading_enabled": True,
            "hook_heading_style": "yellow_pill",
            "hook_heading_text": "INSANE CLUTCH PLAY",
            "duration_mode": "adaptive",
            "min_clip_duration": 15.0,
            "max_clip_duration": 60.0,
            "clips_count": 4,
            "caption_burn_in": False,
        },
    }

    with patch(
        "backend.api.routes.channels.get_channel_videos",
        new=AsyncMock(return_value=mock_videos),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post("/api/channels/", json=payload)
            assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
            data = res.json()
            assert data["channel_name"] == "Gaming Pro Channel"

            profile = data.get("processing_profile")
            assert profile is not None
            assert profile["category"] == "gaming"
            assert profile["facecam_detection"] == "dynamic_auto"
            assert profile["gameplay_framing"] == "fill_blur"
            assert profile["hook_heading_enabled"] is True
            assert profile["hook_heading_style"] == "yellow_pill"
            assert profile["hook_heading_text"] == "INSANE CLUTCH PLAY"
            assert profile["caption_burn_in"] is False

            ch_id = data["id"]
            # Mark as test for teardown
            with SyncSessionLocal() as session:
                ch_db = session.query(Channel).filter(Channel.id == ch_id).first()
                assert ch_db is not None
                ch_db.is_test = True
                ch_db.id = f"test_cat_{unique_suffix}"
                session.commit()
                # Verify persisted profile
                persisted_profile = ch_db.processing_profile
                assert persisted_profile["category"] == "gaming"
                assert persisted_profile["facecam_detection"] == "dynamic_auto"
                assert persisted_profile["hook_heading_enabled"] is True


@pytest.mark.asyncio
async def test_create_channel_with_podcast_category_profile():
    """Verify POST /api/channels/ persists podcast category and multi-speaker sub-configurations."""
    unique_suffix = uuid.uuid4().hex[:8]
    yt_channel_id = f"UC_podcast_{unique_suffix}"
    ch_url = f"https://www.youtube.com/@TheTechPodcast_{unique_suffix}"

    mock_videos = [
        {
            "id": f"vid_pod_{unique_suffix}",
            "title": "Interview with AI Researcher",
            "playlist_channel": "The Tech Podcast",
            "playlist_channel_id": yt_channel_id,
            "duration": 3600,
        }
    ]

    payload = {
        "channel_url": ch_url,
        "auto_clip": True,
        "auto_publish": False,
        "processing_profile": {
            "category": "podcast",
            "multi_speaker_detection": True,
            "podcast_composition": "stacked",
            "clip_generation_mode": "ai_highlights",
            "min_clip_duration": 15.0,
            "max_clip_duration": 45.0,
            "clips_count": 3,
            "caption_burn_in": False,
        },
    }

    with patch(
        "backend.api.routes.channels.get_channel_videos",
        new=AsyncMock(return_value=mock_videos),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post("/api/channels/", json=payload)
            assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
            data = res.json()

            profile = data.get("processing_profile")
            assert profile is not None
            assert profile["category"] == "podcast"
            assert profile["multi_speaker_detection"] is True
            assert profile["podcast_composition"] == "stacked"
            assert profile["clip_generation_mode"] == "ai_highlights"

            ch_id = data["id"]
            with SyncSessionLocal() as session:
                ch_db = session.query(Channel).filter(Channel.id == ch_id).first()
                if ch_db:
                    ch_db.is_test = True
                    ch_db.id = f"test_cat_pod_{unique_suffix}"
                    session.commit()


@pytest.mark.asyncio
async def test_create_channel_with_others_category_profile():
    """Verify POST /api/channels/ persists others category and standard clipping configurations."""
    unique_suffix = uuid.uuid4().hex[:8]
    yt_channel_id = f"UC_others_{unique_suffix}"
    ch_url = f"https://www.youtube.com/@DailyVlogs_{unique_suffix}"

    mock_videos = [
        {
            "id": f"vid_vlog_{unique_suffix}",
            "title": "A Day in Tokyo",
            "playlist_channel": "Daily Vlogs",
            "playlist_channel_id": yt_channel_id,
            "duration": 900,
        }
    ]

    payload = {
        "channel_url": ch_url,
        "auto_clip": False,
        "auto_publish": False,
        "processing_profile": {
            "category": "others",
            "clipping_pattern": "center_crop",
            "clip_generation_mode": "equal_split",
            "duration_mode": "fixed",
            "target_duration": 30.0,
            "min_clip_duration": 15.0,
            "max_clip_duration": 60.0,
            "clips_count": 5,
            "caption_burn_in": False,
        },
    }

    with patch(
        "backend.api.routes.channels.get_channel_videos",
        new=AsyncMock(return_value=mock_videos),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post("/api/channels/", json=payload)
            assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
            data = res.json()

            profile = data.get("processing_profile")
            assert profile is not None
            assert profile["category"] == "others"
            assert profile["clipping_pattern"] == "center_crop"
            assert profile["clip_generation_mode"] == "equal_split"
            assert profile["duration_mode"] == "fixed"
            assert profile["target_duration"] == 30.0

            ch_id = data["id"]
            with SyncSessionLocal() as session:
                ch_db = session.query(Channel).filter(Channel.id == ch_id).first()
                if ch_db:
                    ch_db.is_test = True
                    ch_db.id = f"test_cat_oth_{unique_suffix}"
                    session.commit()


@pytest.mark.asyncio
async def test_create_channel_rejects_invalid_category():
    """Verify that an invalid category value is strictly rejected with HTTP 422."""
    unique_suffix = uuid.uuid4().hex[:8]
    payload = {
        "channel_url": f"https://www.youtube.com/@InvalidCategory_{unique_suffix}",
        "processing_profile": {
            "category": "unsupported_xyz_category",
        },
    }

    mock_videos = [
        {
            "id": f"vid_inv_{unique_suffix}",
            "title": "Invalid Video",
            "playlist_channel": "Invalid Channel",
            "playlist_channel_id": f"UC_inv_{unique_suffix}",
        }
    ]

    with patch(
        "backend.api.routes.channels.get_channel_videos",
        new=AsyncMock(return_value=mock_videos),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post("/api/channels/", json=payload)
            assert res.status_code == 422, f"Expected 422, got {res.status_code}: {res.text}"


@pytest.mark.asyncio
async def test_channel_rejects_caption_burn_in():
    """Verify that caption_burn_in=True is strictly rejected under freeze rules with HTTP 422."""
    unique_suffix = uuid.uuid4().hex[:8]
    payload = {
        "channel_url": f"https://www.youtube.com/@CaptionBurnIn_{unique_suffix}",
        "processing_profile": {
            "category": "gaming",
            "caption_burn_in": True,
        },
    }

    mock_videos = [
        {
            "id": f"vid_burn_{unique_suffix}",
            "title": "BurnIn Video",
            "playlist_channel": "BurnIn Channel",
            "playlist_channel_id": f"UC_burn_{unique_suffix}",
        }
    ]

    with patch(
        "backend.api.routes.channels.get_channel_videos",
        new=AsyncMock(return_value=mock_videos),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            res = await client.post("/api/channels/", json=payload)
            assert res.status_code == 422
            assert "Caption burn-in is strictly disabled" in res.text


@pytest.mark.asyncio
async def test_update_channel_category_profile():
    """Verify PATCH /api/channels/{id} updates category and category sub-configs."""
    unique_suffix = uuid.uuid4().hex[:8]
    ch_id = f"test_cat_patch_{unique_suffix}"

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=f"UC_{unique_suffix}",
            channel_name="Pre-existing Channel",
            channel_url=f"https://www.youtube.com/@PreExisting_{unique_suffix}",
            is_active=True,
            is_test=True,
            processing_profile={
                "category": "others",
                "clipping_pattern": "blur_background",
                "caption_burn_in": False,
            },
        )
        session.add(ch)
        session.commit()

    update_payload = {
        "processing_profile": {
            "category": "gaming",
            "facecam_detection": "squircle",
            "gameplay_framing": "dual_region",
            "hook_heading_enabled": True,
            "hook_heading_style": "neon_cyan",
            "hook_heading_text": "TRIPLE KILL",
            "caption_burn_in": False,
        }
    }

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.patch(f"/api/channels/{ch_id}", json=update_payload)
        assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
        data = res.json()
        assert data["processing_profile"]["category"] == "gaming"
        assert data["processing_profile"]["facecam_detection"] == "squircle"
        assert data["processing_profile"]["gameplay_framing"] == "dual_region"
        assert data["processing_profile"]["hook_heading_enabled"] is True
        assert data["processing_profile"]["hook_heading_style"] == "neon_cyan"

    # Verify DB persistence
    with SyncSessionLocal() as session:
        ch_db = session.query(Channel).filter(Channel.id == ch_id).first()
        assert ch_db is not None
        assert ch_db.processing_profile["category"] == "gaming"
        assert ch_db.processing_profile["facecam_detection"] == "squircle"


@pytest.mark.asyncio
async def test_update_channel_rejects_invalid_category():
    """Verify PATCH /api/channels/{id} rejects invalid category with HTTP 422."""
    unique_suffix = uuid.uuid4().hex[:8]
    ch_id = f"test_cat_patch_inv_{unique_suffix}"

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=f"UC_{unique_suffix}",
            channel_name="Pre-existing Channel",
            channel_url=f"https://www.youtube.com/@PreExisting_{unique_suffix}",
            is_active=True,
            is_test=True,
            processing_profile={"category": "gaming", "caption_burn_in": False},
        )
        session.add(ch)
        session.commit()

    update_payload = {
        "processing_profile": {
            "category": "invalid_bad_category",
        }
    }

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.patch(f"/api/channels/{ch_id}", json=update_payload)
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_get_channels_returns_category_profiles():
    """Verify GET /api/channels/ returns category profiles for channels."""
    unique_suffix = uuid.uuid4().hex[:8]
    ch_id = f"test_cat_get_{unique_suffix}"

    with SyncSessionLocal() as session:
        ch = Channel(
            id=ch_id,
            youtube_channel_id=f"UC_{unique_suffix}",
            channel_name="List Category Channel",
            channel_url=f"https://www.youtube.com/@ListCategory_{unique_suffix}",
            is_active=True,
            is_test=True,
            processing_profile={
                "category": "podcast",
                "multi_speaker_detection": True,
                "podcast_composition": "camera_following",
                "caption_burn_in": False,
            },
        )
        session.add(ch)
        session.commit()

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.get("/api/channels/?include_test=true")
        assert res.status_code == 200
        channels_list = res.json()
        target = next((c for c in channels_list if c["id"] == ch_id), None)
        assert target is not None, f"Channel {ch_id} not found in response"
        prof = target.get("processing_profile")
        assert prof is not None
        assert prof["category"] == "podcast"
        assert prof["multi_speaker_detection"] is True
        assert prof["podcast_composition"] == "camera_following"
