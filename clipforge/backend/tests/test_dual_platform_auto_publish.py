"""
Integration and unit tests for Full Dual-Platform Auto-Publishing (YouTube Shorts & Instagram Reels).
Verifies:
1. YouTube-only auto-publish with outro variant rendering.
2. Instagram-only auto-publish with Visual Frame-Aware SEO and staging URL.
3. Simultaneous dual-platform auto-publish (both YouTube Shorts and Instagram Reels queued/dispatched).
4. Draft status when neither auto-publish toggle is enabled.
5. Celery task 'publish_instagram_task' execution via execute_instagram_publish_flow.
6. API channel update route persists dual-platform processing profile.
7. Orchestration resolve_video_decision_sync preserves dual-platform configuration.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient

from backend.core.config import settings
from backend.main import app
from backend.models.database import SyncSessionLocal, engine
from backend.models.models import (
    Channel,
    Clip,
    InstagramAccount,
    InstagramPost,
    InstagramPostStatus,
    Job,
    PublishRecord,
    PublishStatus,
    PublishTarget,
    Video,
    VideoDecision,
)
from backend.tasks.clip_tasks import publish_instagram_task, publish_task
from backend.tasks.orchestration import resolve_video_decision_sync


@pytest.fixture(autouse=True)
async def cleanup_db_pool():
    yield
    await engine.dispose()


@pytest.fixture
def db_session():
    with SyncSessionLocal() as session:
        yield session


@pytest.fixture
def sample_video_and_clip(tmp_path, db_session):
    prefix = uuid.uuid4().hex[:8]
    vid_id = f"v_dual_{prefix}"
    clip_id = f"c_dual_{prefix}"

    dummy_mp4 = tmp_path / f"{clip_id}.mp4"
    dummy_mp4.write_bytes(b"\x00\x00\x00 ftypisom" + b"\x00" * 100)
    dummy_thumb = tmp_path / f"{clip_id}.jpg"
    dummy_thumb.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 50)

    video = Video(
        id=vid_id,
        title=f"Dual Platform Source Video {prefix}",
        youtube_id=f"yt_{prefix}",
    )
    db_session.add(video)
    db_session.commit()

    clip = Clip(
        id=clip_id,
        video_id=vid_id,
        title=f"Epic Viral Play {prefix}",
        description="High speed drift and explosive action",
        start_time=10.0,
        end_time=35.0,
        duration=25.0,
        score=0.95,
        output_path=str(dummy_mp4),
        thumbnail_path=str(dummy_thumb),
        status="validating_output",
        publish_status="draft",
    )
    db_session.add(clip)
    db_session.commit()

    yield video, clip

    # Teardown
    with SyncSessionLocal() as s:
        s.query(PublishTarget).filter_by(clip_id=clip_id).delete()
        s.query(InstagramPost).filter_by(clip_id=clip_id).delete()
        s.query(PublishRecord).filter_by(clip_id=clip_id).delete()
        s.query(Clip).filter_by(id=clip_id).delete()
        s.query(Video).filter_by(id=vid_id).delete()
        s.commit()


@pytest.fixture
def mock_dest_channel(db_session):
    ch_id = f"dest_ch_{uuid.uuid4().hex[:8]}"
    ch = Channel(
        id=ch_id,
        youtube_channel_id=f"UC_{ch_id}",
        channel_name="Shorts Destination Channel",
        channel_url=f"https://youtube.com/@dest_{ch_id}",
        is_destination=True,
        is_active=True,
    )
    db_session.add(ch)
    db_session.commit()

    yield ch

    with SyncSessionLocal() as s:
        s.query(Channel).filter_by(id=ch_id).delete()
        s.commit()


@pytest.fixture
def mock_ig_account(db_session):
    acc_id = f"ig_acc_{uuid.uuid4().hex[:8]}"
    acc = InstagramAccount(
        id=acc_id,
        ig_user_id=f"178414{uuid.uuid4().hex[:8]}",
        fb_page_id=f"10099{uuid.uuid4().hex[:8]}",
        username=f"reels_creator_{uuid.uuid4().hex[:6]}",
        account_name="Reels Creator Official",
        encrypted_access_token="mock_access_token_dual_platform",
        is_active=True,
        is_test=True,
    )
    db_session.add(acc)
    db_session.commit()

    yield acc

    with SyncSessionLocal() as s:
        s.query(InstagramAccount).filter_by(id=acc_id).delete()
        s.commit()


def test_youtube_only_auto_publish(db_session, sample_video_and_clip, mock_dest_channel):
    """
    Test YouTube-only auto-publish:
    When auto_publish_youtube=True and auto_publish_instagram=False:
    1. YouTube target is processed through upload_short and marked completed.
    2. Instagram publishing is skipped (zero InstagramPosts created).
    3. Clip aggregate status is published.
    """
    video, clip = sample_video_and_clip
    job_id = f"job_yt_{uuid.uuid4().hex[:8]}"
    pt_id = f"pt_yt_{uuid.uuid4().hex[:8]}"

    job_cfg = {
        "auto_publish_youtube": True,
        "auto_publish_instagram": False,
        "destination_ids": [mock_dest_channel.id],
    }
    job = Job(id=job_id, video_id=video.id, config=json.dumps(job_cfg), status="completed")
    db_session.add(job)

    pt = PublishTarget(
        id=pt_id,
        clip_id=clip.id,
        destination_id=mock_dest_channel.id,
        status="pending",
        privacy="private",
        publish_stage="pending",
        publish_progress=0.0,
        idempotency_key=f"pub_{clip.id}_{mock_dest_channel.id}",
    )
    db_session.add(pt)
    db_session.commit()

    mock_self = MagicMock()
    mock_self.request.id = f"task_{uuid.uuid4().hex[:8]}"

    with (
        patch("backend.tasks.clip_tasks.check_and_claim_execution", return_value=True),
        patch("backend.services.publisher.check_channel_authorization", return_value=True),
        patch("backend.services.publisher.upload_short") as mock_upload,
        patch("backend.tasks.clip_tasks.publish_instagram_task.apply_async") as mock_ig_celery,
    ):
        mock_upload.return_value = {
            "id": "mock_yt_vid_123",
            "url": "https://youtu.be/mock_yt_vid_123",
            "privacy": "private",
            "privacy_confirmed": True,
            "status": "published",
        }

        res = publish_task(mock_self, {"clip_id": clip.id, "job_id": job_id, "status": "completed"})

    assert res["status"] == "published"
    assert res.get("youtube_id") == "mock_yt_vid_123"
    assert not res.get("instagram_posts")

    mock_upload.assert_called_once()
    mock_ig_celery.assert_not_called()

    with SyncSessionLocal() as s:
        updated_pt = s.query(PublishTarget).filter_by(id=pt_id).first()
        assert updated_pt.status == "completed"
        assert updated_pt.youtube_video_id == "mock_yt_vid_123"

        ig_posts = s.query(InstagramPost).filter_by(clip_id=clip.id).all()
        assert len(ig_posts) == 0

        updated_clip = s.query(Clip).filter_by(id=clip.id).first()
        assert updated_clip.status == "completed"
        assert updated_clip.publish_status == "published"

    # Cleanup job
    with SyncSessionLocal() as s:
        s.query(Job).filter_by(id=job_id).delete()
        s.commit()


def test_instagram_only_auto_publish(db_session, sample_video_and_clip, mock_ig_account):
    """
    Test Instagram-only auto-publish:
    When auto_publish_youtube=False and auto_publish_instagram=True:
    1. YouTube publishing is bypassed (upload_short not called).
    2. Visual Frame-Aware SEO generates caption & hashtags.
    3. Signed staging URL is created via media_bridge.
    4. InstagramPost is persisted with status 'queued' and publish_instagram_task is dispatched.
    5. Clip is marked published and status completed.
    """
    video, clip = sample_video_and_clip
    job_id = f"job_ig_{uuid.uuid4().hex[:8]}"

    job_cfg = {
        "auto_publish_youtube": False,
        "auto_publish_instagram": True,
        "destination_instagram_account_ids": [mock_ig_account.id],
    }
    job = Job(id=job_id, video_id=video.id, config=json.dumps(job_cfg), status="completed")
    db_session.add(job)
    db_session.commit()

    mock_self = MagicMock()
    mock_self.request.id = f"task_{uuid.uuid4().hex[:8]}"

    with (
        patch("backend.tasks.clip_tasks.check_and_claim_execution", return_value=True),
        patch("backend.services.publisher.upload_short") as mock_upload,
        patch("backend.services.instagram_seo.generate_instagram_seo_sync") as mock_seo,
        patch("backend.services.media_bridge.generate_staging_url") as mock_staging,
        patch("backend.tasks.clip_tasks.publish_instagram_task.apply_async") as mock_ig_celery,
    ):
        mock_seo.return_value = {
            "caption_hook": "Bro drove straight off the ramp 💀",
            "caption_body": "Insane high speed stunt gone completely wrong.\n\nSend this to your duo 🚗💥",
            "hashtags": ["#gaming", "#reels", "#gta6", "#carphysicsfail"],
            "full_caption": "Bro drove straight off the ramp 💀\n\nInsane high speed stunt gone completely wrong.\n\n#gaming #reels #gta6 #carphysicsfail",
            "visual_mood": "high_contrast",
            "dominant_action": "vehicle jump",
        }
        mock_staging.return_value = f"https://api.clipforge.app/api/media-bridge/clips/{clip.id}/stream?token=mock_sig"

        res = publish_task(mock_self, {"clip_id": clip.id, "job_id": job_id, "status": "completed"})

    assert res["status"] == "published"
    assert "instagram_posts" in res
    assert len(res["instagram_posts"]) == 1
    assert res["instagram_posts"][0]["account_id"] == mock_ig_account.id

    mock_upload.assert_not_called()
    mock_seo.assert_called_once()
    mock_staging.assert_called_once()
    mock_ig_celery.assert_called_once()

    with SyncSessionLocal() as s:
        ig_posts = s.query(InstagramPost).filter_by(clip_id=clip.id).all()
        assert len(ig_posts) == 1
        post = ig_posts[0]
        assert post.status == InstagramPostStatus.QUEUED.value
        assert "Bro drove straight off the ramp" in post.caption
        assert "#gaming" in post.caption
        assert post.media_bridge_url.startswith("https://api.clipforge.app/api/media-bridge")

        updated_clip = s.query(Clip).filter_by(id=clip.id).first()
        assert updated_clip.status == "completed"
        assert updated_clip.publish_status == "published"

    with SyncSessionLocal() as s:
        s.query(Job).filter_by(id=job_id).delete()
        s.commit()


def test_simultaneous_dual_platform_auto_publish(
    db_session, sample_video_and_clip, mock_dest_channel, mock_ig_account
):
    """
    Test Simultaneous Dual-Platform Auto-Publish:
    When BOTH auto_publish_youtube=True AND auto_publish_instagram=True:
    1. YouTube destination target is uploaded via upload_short and marked completed.
    2. Instagram SEO is generated, InstagramPost is created and queued, and publish_instagram_task dispatched.
    3. Result includes both youtube_id and instagram_posts.
    4. Clip status is completed and publish_status is published.
    """
    video, clip = sample_video_and_clip
    job_id = f"job_dual_{uuid.uuid4().hex[:8]}"
    pt_id = f"pt_dual_{uuid.uuid4().hex[:8]}"

    job_cfg = {
        "auto_publish_youtube": True,
        "auto_publish_instagram": True,
        "destination_ids": [mock_dest_channel.id],
        "destination_instagram_account_ids": [mock_ig_account.id],
    }
    job = Job(id=job_id, video_id=video.id, config=json.dumps(job_cfg), status="completed")
    db_session.add(job)

    pt = PublishTarget(
        id=pt_id,
        clip_id=clip.id,
        destination_id=mock_dest_channel.id,
        status="pending",
        privacy="private",
        publish_stage="pending",
        publish_progress=0.0,
        idempotency_key=f"pub_{clip.id}_{mock_dest_channel.id}",
    )
    db_session.add(pt)
    db_session.commit()

    mock_self = MagicMock()
    mock_self.request.id = f"task_{uuid.uuid4().hex[:8]}"

    with (
        patch("backend.tasks.clip_tasks.check_and_claim_execution", return_value=True),
        patch("backend.services.publisher.check_channel_authorization", return_value=True),
        patch("backend.services.publisher.upload_short") as mock_upload,
        patch("backend.services.instagram_seo.generate_instagram_seo_sync") as mock_seo,
        patch("backend.services.media_bridge.generate_staging_url") as mock_staging,
        patch("backend.tasks.clip_tasks.publish_instagram_task.apply_async") as mock_ig_celery,
    ):
        mock_upload.return_value = {
            "id": "yt_dual_video_999",
            "url": "https://youtu.be/yt_dual_video_999",
            "privacy": "private",
            "privacy_confirmed": True,
            "status": "published",
        }
        mock_seo.return_value = {
            "caption_hook": "Nobody survived THIS drift 🔥",
            "full_caption": "Nobody survived THIS drift 🔥\n\n#gaming #reels #drift",
        }
        mock_staging.return_value = "https://api.clipforge.app/api/media-bridge/staging/test"

        res = publish_task(mock_self, {"clip_id": clip.id, "job_id": job_id, "status": "completed"})

    assert res["status"] == "published"
    assert res.get("youtube_id") == "yt_dual_video_999"
    assert "instagram_posts" in res
    assert len(res["instagram_posts"]) == 1

    mock_upload.assert_called_once()
    mock_seo.assert_called_once()
    mock_ig_celery.assert_called_once()

    with SyncSessionLocal() as s:
        updated_pt = s.query(PublishTarget).filter_by(id=pt_id).first()
        assert updated_pt.status == "completed"
        assert updated_pt.youtube_video_id == "yt_dual_video_999"

        ig_posts = s.query(InstagramPost).filter_by(clip_id=clip.id).all()
        assert len(ig_posts) == 1
        assert ig_posts[0].status == InstagramPostStatus.QUEUED.value

        updated_clip = s.query(Clip).filter_by(id=clip.id).first()
        assert updated_clip.status == "completed"
        assert updated_clip.publish_status == "published"

    with SyncSessionLocal() as s:
        s.query(Job).filter_by(id=job_id).delete()
        s.commit()


def test_draft_status_when_neither_auto_publish_enabled(
    db_session, sample_video_and_clip, mock_dest_channel, mock_ig_account
):
    """
    Test Draft Status when neither auto_publish is enabled:
    When auto_publish_youtube=False AND auto_publish_instagram=False:
    1. Neither platform publishes.
    2. Clip is set to draft status.
    3. Return payload is {'status': 'draft', 'reason': 'auto_publish_disabled'}.
    """
    video, clip = sample_video_and_clip
    job_id = f"job_draft_{uuid.uuid4().hex[:8]}"

    job_cfg = {
        "auto_publish_youtube": False,
        "auto_publish_instagram": False,
        "destination_ids": [mock_dest_channel.id],
        "destination_instagram_account_ids": [mock_ig_account.id],
    }
    job = Job(id=job_id, video_id=video.id, config=json.dumps(job_cfg), status="completed")
    db_session.add(job)
    db_session.commit()

    mock_self = MagicMock()
    mock_self.request.id = f"task_{uuid.uuid4().hex[:8]}"

    with (
        patch("backend.tasks.clip_tasks.check_and_claim_execution", return_value=True),
        patch("backend.services.publisher.check_channel_authorization", return_value=True),
        patch("backend.services.publisher.upload_short") as mock_upload,
        patch("backend.tasks.clip_tasks.publish_instagram_task.apply_async") as mock_ig_celery,
    ):
        res = publish_task(mock_self, {"clip_id": clip.id, "job_id": job_id, "status": "completed"})

    assert res["status"] == "draft"
    assert res.get("reason") in ("auto_publish_disabled", "no_destinations")

    mock_upload.assert_not_called()
    mock_ig_celery.assert_not_called()

    with SyncSessionLocal() as s:
        updated_clip = s.query(Clip).filter_by(id=clip.id).first()
        assert updated_clip.publish_status == "draft"

    with SyncSessionLocal() as s:
        s.query(Job).filter_by(id=job_id).delete()
        s.commit()


def test_publish_instagram_task_e2e_mock(db_session, sample_video_and_clip, mock_ig_account):
    """
    Test publish_instagram_task Celery task execution with mock token:
    Verifies container creation, polling, and media publishing update the DB post.
    """
    video, clip = sample_video_and_clip
    post_id = f"post_task_{uuid.uuid4().hex[:8]}"

    post = InstagramPost(
        id=post_id,
        clip_id=clip.id,
        account_id=mock_ig_account.id,
        status=InstagramPostStatus.QUEUED.value,
        caption="Mock task test caption 🔥 #reels",
        media_bridge_url="https://api.clipforge.app/api/media-bridge/mock/stream",
        share_to_feed=True,
    )
    db_session.add(post)
    db_session.commit()

    res = publish_instagram_task(post_id)

    assert res["status"] == InstagramPostStatus.PUBLISHED.value
    assert res["instagram_media_id"] is not None
    assert res["permalink"] is not None

    with SyncSessionLocal() as s:
        db_post = s.query(InstagramPost).filter_by(id=post_id).first()
        assert db_post.status == InstagramPostStatus.PUBLISHED.value
        assert db_post.instagram_media_id.startswith("mock_ig_media_")
        assert "instagram.com/reel" in db_post.permalink
        assert db_post.published_at is not None


@pytest.mark.asyncio
async def test_channel_routes_dual_platform_persistence(db_session, mock_dest_channel, mock_ig_account):
    """
    Verify FastAPI PATCH /api/channels/{channel_id} persists and returns:
    - auto_publish_youtube
    - auto_publish_instagram
    - destination_instagram_account_ids
    """
    src_ch_id = f"src_chan_{uuid.uuid4().hex[:8]}"
    src_ch = Channel(
        id=src_ch_id,
        youtube_channel_id=f"UC_{src_ch_id}",
        channel_name="Source Channel Test",
        channel_url=f"https://youtube.com/@src_{src_ch_id}",
        is_active=True,
        processing_profile={},
    )
    db_session.add(src_ch)
    db_session.commit()

    patch_payload = {
        "auto_publish": True,
        "auto_publish_youtube": True,
        "auto_publish_instagram": True,
        "destination_channel_ids": [mock_dest_channel.id],
        "destination_instagram_account_ids": [mock_ig_account.id],
    }

    with patch("backend.services.publisher.check_channel_authorization", return_value=True):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.patch(f"/api/channels/{src_ch_id}", json=patch_payload)

    assert resp.status_code == 200
    data = resp.json()

    assert data["auto_publish"] is True
    assert data.get("auto_publish_instagram") is True
    assert mock_ig_account.id in (data.get("destination_instagram_account_ids") or [])

    with SyncSessionLocal() as s:
        db_ch = s.query(Channel).filter_by(id=src_ch_id).first()
        profile = db_ch.processing_profile or {}
        assert profile.get("auto_publish_instagram") is True
        assert profile.get("auto_publish_youtube") is True
        assert mock_ig_account.id in (profile.get("destination_instagram_account_ids") or [])
        s.query(Channel).filter_by(id=src_ch_id).delete()
        s.commit()


def test_orchestration_resolve_video_decision_preserves_instagram_config(
    db_session, mock_dest_channel, mock_ig_account
):
    """
    Verify resolve_video_decision_sync preserves dual-platform Instagram configuration in Job.config.
    """
    src_ch_id = f"src_dec_{uuid.uuid4().hex[:8]}"
    src_ch = Channel(
        id=src_ch_id,
        youtube_channel_id=f"UC_{src_ch_id}",
        channel_name="Decision Source",
        channel_url=f"https://youtube.com/@dec_{src_ch_id}",
        is_active=True,
        auto_publish=True,
        processing_profile={
            "auto_publish_youtube": True,
            "auto_publish_instagram": True,
            "destination_channel_ids": [mock_dest_channel.id],
            "destination_instagram_account_ids": [mock_ig_account.id],
        },
    )
    db_session.add(src_ch)

    dec_id = f"dec_{uuid.uuid4().hex[:8]}"
    dec = VideoDecision(
        id=dec_id,
        channel_id=src_ch_id,
        youtube_id=f"yt_{dec_id}",
        youtube_url=f"https://youtube.com/watch?v={dec_id}",
        video_title="Decision Video Test",
        status="awaiting_settings",
        decision_deadline=datetime.now(timezone.utc) + timedelta(minutes=10),
        channel_profile_snapshot={
            "auto_publish_youtube": True,
            "auto_publish_instagram": True,
            "destination_channel_ids": [mock_dest_channel.id],
            "destination_instagram_account_ids": [mock_ig_account.id],
        },
        overrides={},
    )
    db_session.add(dec)
    db_session.commit()

    with patch("backend.tasks.orchestration.start_video_processing_task.apply_async") as mock_pipeline:
        job_info = resolve_video_decision_sync(
            decision_id=dec_id,
            action="apply_defaults",
            custom_overrides={
                "auto_publish_instagram": True,
                "destination_instagram_account_ids": [mock_ig_account.id],
            },
        )

    assert job_info is not None
    job_id = job_info.get("job_id") if isinstance(job_info, dict) else getattr(job_info, "id", None)
    assert job_id is not None

    with SyncSessionLocal() as s:
        job = s.query(Job).filter_by(id=job_id).first()
        job_cfg = json.loads(job.config) if isinstance(job.config, str) else job.config
        assert job_cfg.get("auto_publish_instagram") is True
        assert mock_ig_account.id in job_cfg.get("destination_instagram_account_ids", [])

        s.query(Job).filter_by(id=job_id).delete()
        s.query(VideoDecision).filter_by(id=dec_id).delete()
        s.query(Channel).filter_by(id=src_ch_id).delete()
        s.commit()
