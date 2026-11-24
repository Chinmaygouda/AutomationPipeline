"""
test_instagram_models_and_migration.py
=======================================
Verification test suite for Milestone 1: Database Models & Migration.

Covers:
1. Model property verification (InstagramAccount, InstagramPost, InstagramPostStatus):
   - Column types, lengths, nullability, unique constraint on ig_user_id, defaults, server defaults.
   - Foreign key targets (clips.id, instagram_accounts.id) and ON DELETE CASCADE.
   - ORM relationships (InstagramAccount.posts with cascade="all, delete-orphan", InstagramPost.account, InstagramPost.clip).
2. SQLite in-memory relational cascading verification (PRAGMA foreign_keys = ON):
   - Deleting Clip cascades to InstagramPost.
   - Deleting InstagramAccount cascades to InstagramPost.
   - Deleting Video cascades to Clip which cascades to InstagramPost (multi-tier).
   - Account and Clip isolation (deleting Account A only affects Account A's posts).
   - ORM delete-orphan behavior.
3. Alembic DAG & migration linear head verification:
   - Revision metadata: revision == 'a7b8c9d0e1f2', down_revision == 'f2c3d4e5a6b7'.
   - Single linear head: script_dir.get_heads() == ['a7b8c9d0e1f2'].
   - Full linear down_revision chain: a7b8c9d0e1f2 -> f2c3d4e5a6b7 -> e6b08e7ccc8c.
4. Alembic upgrade() and downgrade() operation verification:
   - Upgrade creates tables, columns, constraints, and indexes in correct order.
   - Downgrade drops indexes and tables in reverse order.
5. YouTube models freeze invariant:
   - Clip class has ZERO relationships added (len(relationships) == 0).
   - Channel, PublishTarget, and PublishRecord classes remain 100% frozen and unaltered.
"""

import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest
from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    create_engine,
    event,
    inspect,
    text,
)
from sqlalchemy.orm import Session
from httpx import ASGITransport, AsyncClient

# Ensure backend root is on sys.path
BASE_DIR = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(BASE_DIR))

from backend.alembic.versions import (
    a7b8c9d0e1f2_add_instagram_accounts_and_posts as migration_module,
    b8c9d0e1f2a3_add_publishing_settings_to_instagram_accounts as pub_migration_module,
)
from backend.main import app
from backend.models.database import Base, engine
from backend.models.models import (
    Channel,
    Clip,
    InstagramAccount,
    InstagramPost,
    InstagramPostStatus,
    Job,
    PublishRecord,
    PublishTarget,
    Video,
)


# =============================================================================
# 1. ENUM & MODEL COLUMN PROPERTY TESTS
# =============================================================================

def test_instagram_post_status_enum():
    """Verify InstagramPostStatus enum members and values."""
    assert InstagramPostStatus.QUEUED.value == "queued"
    assert InstagramPostStatus.CREATING_CONTAINER.value == "creating_container"
    assert InstagramPostStatus.POLLING.value == "polling"
    assert InstagramPostStatus.PUBLISHED.value == "published"
    assert InstagramPostStatus.FAILED.value == "failed"


def test_instagram_account_columns():
    """Verify InstagramAccount column definitions, types, nullability, defaults, and constraints."""
    table = InstagramAccount.__table__

    # Primary key
    id_col = table.c.id
    assert id_col.primary_key is True
    assert isinstance(id_col.type, String)
    assert id_col.type.length == 36

    # ig_user_id
    ig_user_col = table.c.ig_user_id
    assert ig_user_col.nullable is False
    assert isinstance(ig_user_col.type, String)
    assert ig_user_col.type.length == 64
    assert ig_user_col.unique is True
    assert ig_user_col.index is True

    # fb_page_id
    fb_page_col = table.c.fb_page_id
    assert fb_page_col.nullable is False
    assert isinstance(fb_page_col.type, String)
    assert fb_page_col.type.length == 64

    # username
    user_col = table.c.username
    assert user_col.nullable is False
    assert isinstance(user_col.type, String)
    assert user_col.type.length == 255

    # account_name
    name_col = table.c.account_name
    assert name_col.nullable is True
    assert isinstance(name_col.type, String)
    assert name_col.type.length == 255

    # profile_picture_url
    pic_col = table.c.profile_picture_url
    assert pic_col.nullable is True
    assert isinstance(pic_col.type, String)
    assert pic_col.type.length == 1024

    # encrypted_access_token
    token_col = table.c.encrypted_access_token
    assert token_col.nullable is False
    assert isinstance(token_col.type, Text)

    # token_expires_at
    expires_col = table.c.token_expires_at
    assert expires_col.nullable is True
    assert isinstance(expires_col.type, DateTime)
    assert expires_col.type.timezone is True

    # is_active
    active_col = table.c.is_active
    assert active_col.nullable is False
    assert isinstance(active_col.type, Boolean)
    assert active_col.default.arg is True
    assert str(active_col.server_default.arg).strip("'\"") == "true"
    assert active_col.index is True

    # is_test
    test_col = table.c.is_test
    assert test_col.nullable is False
    assert isinstance(test_col.type, Boolean)
    assert test_col.default.arg is False
    assert str(test_col.server_default.arg).strip("'\"") == "false"
    assert test_col.index is True

    # publishing_settings
    pub_col = table.c.publishing_settings
    assert pub_col.nullable is True
    assert isinstance(pub_col.type, JSON)

    # created_at & updated_at
    created_col = table.c.created_at
    assert created_col.nullable is False
    assert isinstance(created_col.type, DateTime)
    assert created_col.type.timezone is True
    assert created_col.server_default is not None

    updated_col = table.c.updated_at
    assert updated_col.nullable is False
    assert isinstance(updated_col.type, DateTime)
    assert updated_col.type.timezone is True
    assert updated_col.server_default is not None


def test_instagram_post_columns():
    """Verify InstagramPost column definitions, foreign keys, types, nullability, and defaults."""
    table = InstagramPost.__table__

    # Primary key
    id_col = table.c.id
    assert id_col.primary_key is True
    assert isinstance(id_col.type, String)
    assert id_col.type.length == 36

    # clip_id FK
    clip_id_col = table.c.clip_id
    assert clip_id_col.nullable is False
    assert isinstance(clip_id_col.type, String)
    assert clip_id_col.type.length == 36
    assert clip_id_col.index is True
    assert len(clip_id_col.foreign_keys) == 1
    fk_clip = next(iter(clip_id_col.foreign_keys))
    assert fk_clip.target_fullname == "clips.id"
    assert fk_clip.ondelete == "CASCADE"

    # account_id FK
    acc_id_col = table.c.account_id
    assert acc_id_col.nullable is False
    assert isinstance(acc_id_col.type, String)
    assert acc_id_col.type.length == 36
    assert acc_id_col.index is True
    assert len(acc_id_col.foreign_keys) == 1
    fk_acc = next(iter(acc_id_col.foreign_keys))
    assert fk_acc.target_fullname == "instagram_accounts.id"
    assert fk_acc.ondelete == "CASCADE"

    # status
    status_col = table.c.status
    assert status_col.nullable is False
    assert isinstance(status_col.type, String)
    assert status_col.type.length == 32
    assert status_col.default.arg == "queued"
    assert str(status_col.server_default.arg).strip("'\"") == "queued"
    assert status_col.index is True

    # caption
    caption_col = table.c.caption
    assert caption_col.nullable is False
    assert isinstance(caption_col.type, Text)

    # share_to_feed
    feed_col = table.c.share_to_feed
    assert feed_col.nullable is False
    assert isinstance(feed_col.type, Boolean)
    assert feed_col.default.arg is True
    assert str(feed_col.server_default.arg).strip("'\"") == "true"

    # retry_count
    retry_col = table.c.retry_count
    assert retry_col.nullable is False
    assert isinstance(retry_col.type, Integer)
    assert retry_col.default.arg == 0
    assert str(retry_col.server_default.arg).strip("'\"") == "0"

    # Nullable optional columns
    assert table.c.creation_id.nullable is True
    assert table.c.instagram_media_id.nullable is True
    assert table.c.permalink.nullable is True
    assert table.c.media_bridge_url.nullable is True
    assert table.c.error_message.nullable is True
    assert table.c.published_at.nullable is True


def test_instagram_relationships():
    """Verify bidirectional InstagramAccount <-> InstagramPost and unidirectional InstagramPost -> Clip."""
    # Account -> Posts
    account_rel = inspect(InstagramAccount).relationships["posts"]
    assert account_rel.target == InstagramPost.__table__
    assert account_rel.back_populates == "account"
    assert "delete-orphan" in account_rel.cascade

    # Post -> Account
    post_acc_rel = inspect(InstagramPost).relationships["account"]
    assert post_acc_rel.target == InstagramAccount.__table__
    assert post_acc_rel.back_populates == "posts"

    # Post -> Clip (unidirectional)
    post_clip_rel = inspect(InstagramPost).relationships["clip"]
    assert post_clip_rel.target == Clip.__table__
    assert post_clip_rel.back_populates is None


# =============================================================================
# 2. SQLITE IN-MEMORY CASCADES & RELATIONAL BEHAVIOR
# =============================================================================

@pytest.fixture
def sqlite_session():
    """In-memory SQLite session with PRAGMA foreign_keys = ON."""
    engine = create_engine("sqlite:///:memory:")

    @event.listens_for(engine, "connect")
    def enable_sqlite_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON;")
        cursor.close()

    Base.metadata.create_all(engine)

    with Session(engine) as session:
        yield session

    engine.dispose()


def test_clip_deletion_cascades_to_instagram_post(sqlite_session):
    """Verify deleting a Clip automatically cascades and deletes linked InstagramPost."""
    session = sqlite_session

    # Commit parent video first to satisfy clips.video_id FK
    video = Video(id="v1", title="Test Video")
    session.add(video)
    session.commit()

    # Add child clip and account
    clip = Clip(id="c1", video_id="v1", title="Test Clip", start_time=0.0, end_time=10.0, duration=10.0)
    acc = InstagramAccount(
        id="acc1",
        ig_user_id="ig_12345",
        fb_page_id="fb_12345",
        username="clipforge_tester",
        encrypted_access_token="encrypted_secret_token",
    )
    session.add_all([clip, acc])
    session.commit()

    # Setup InstagramPost
    post = InstagramPost(
        id="p1",
        clip_id="c1",
        account_id="acc1",
        caption="Check out this clip! #reels",
    )
    session.add(post)
    session.commit()

    assert session.query(InstagramPost).filter_by(id="p1").count() == 1

    # Delete parent Clip via raw SQL DELETE to test DB-level cascade
    session.execute(text("DELETE FROM clips WHERE id = 'c1';"))
    session.commit()

    # Verify InstagramPost was cascade-deleted
    assert session.query(InstagramPost).filter_by(id="p1").count() == 0
    # Account should still exist
    assert session.query(InstagramAccount).filter_by(id="acc1").count() == 1


def test_instagram_account_deletion_cascades_to_instagram_post(sqlite_session):
    """Verify deleting an InstagramAccount cascades and deletes linked InstagramPost."""
    session = sqlite_session

    video = Video(id="v2", title="Test Video 2")
    session.add(video)
    session.commit()

    clip = Clip(id="c2", video_id="v2", title="Test Clip 2", start_time=0.0, end_time=10.0, duration=10.0)
    acc = InstagramAccount(
        id="acc2",
        ig_user_id="ig_67890",
        fb_page_id="fb_67890",
        username="gamer_reels",
        encrypted_access_token="encrypted_secret_token_2",
    )
    session.add_all([clip, acc])
    session.commit()

    post = InstagramPost(
        id="p2",
        clip_id="c2",
        account_id="acc2",
        caption="Insane clutch gameplay #gaming",
    )
    session.add(post)
    session.commit()

    assert session.query(InstagramPost).filter_by(id="p2").count() == 1

    # Delete parent InstagramAccount via raw SQL DELETE
    session.execute(text("DELETE FROM instagram_accounts WHERE id = 'acc2';"))
    session.commit()

    # InstagramPost is gone
    assert session.query(InstagramPost).filter_by(id="p2").count() == 0
    # Clip should still exist
    assert session.query(Clip).filter_by(id="c2").count() == 1


def test_video_deletion_cascades_to_instagram_post(sqlite_session):
    """Verify multi-tier cascade: Video -> Clip -> InstagramPost."""
    session = sqlite_session

    video = Video(id="v3", title="Multi-Tier Video")
    session.add(video)
    session.commit()

    clip = Clip(id="c3", video_id="v3", title="Multi-Tier Clip", start_time=0.0, end_time=15.0, duration=15.0)
    acc = InstagramAccount(
        id="acc3",
        ig_user_id="ig_multi",
        fb_page_id="fb_multi",
        username="multi_user",
        encrypted_access_token="token_multi",
    )
    session.add_all([clip, acc])
    session.commit()

    post = InstagramPost(
        id="p3",
        clip_id="c3",
        account_id="acc3",
        caption="Multi-tier cascade test #reels",
    )
    session.add(post)
    session.commit()

    assert session.query(InstagramPost).filter_by(id="p3").count() == 1

    # Delete root Video
    session.execute(text("DELETE FROM videos WHERE id = 'v3';"))
    session.commit()

    # Both Clip and InstagramPost must be gone
    assert session.query(Clip).filter_by(id="c3").count() == 0
    assert session.query(InstagramPost).filter_by(id="p3").count() == 0
    # Account survives
    assert session.query(InstagramAccount).filter_by(id="acc3").count() == 1


def test_cascade_isolation_across_multiple_accounts(sqlite_session):
    """Verify deleting Account A only deletes Account A's posts, leaving Account B intact."""
    session = sqlite_session

    video = Video(id="v_iso", title="Isolation Video")
    session.add(video)
    session.commit()

    clip = Clip(id="c_iso", video_id="v_iso", title="Isolation Clip", start_time=0.0, end_time=10.0, duration=10.0)
    acc_a = InstagramAccount(
        id="acc_a",
        ig_user_id="ig_a",
        fb_page_id="fb_a",
        username="user_a",
        encrypted_access_token="tok_a",
    )
    acc_b = InstagramAccount(
        id="acc_b",
        ig_user_id="ig_b",
        fb_page_id="fb_b",
        username="user_b",
        encrypted_access_token="tok_b",
    )
    session.add_all([clip, acc_a, acc_b])
    session.commit()

    post_a = InstagramPost(id="p_a", clip_id="c_iso", account_id="acc_a", caption="Post A")
    post_b = InstagramPost(id="p_b", clip_id="c_iso", account_id="acc_b", caption="Post B")
    session.add_all([post_a, post_b])
    session.commit()

    # Delete Account A
    session.execute(text("DELETE FROM instagram_accounts WHERE id = 'acc_a';"))
    session.commit()

    # Assert Post A deleted, but Post B and Account B remain
    assert session.query(InstagramPost).filter_by(id="p_a").count() == 0
    assert session.query(InstagramPost).filter_by(id="p_b").count() == 1
    assert session.query(InstagramAccount).filter_by(id="acc_b").count() == 1


def test_orm_delete_orphan_cascade(sqlite_session):
    """Verify ORM cascade='all, delete-orphan' deletes post when removed from account.posts."""
    session = sqlite_session

    video = Video(id="v_orph", title="Orphan Video")
    session.add(video)
    session.commit()

    clip = Clip(id="c_orph", video_id="v_orph", title="Orphan Clip", start_time=0.0, end_time=10.0, duration=10.0)
    acc = InstagramAccount(
        id="acc_orph",
        ig_user_id="ig_orph",
        fb_page_id="fb_orph",
        username="orphan_user",
        encrypted_access_token="tok_orph",
    )
    session.add_all([clip, acc])
    session.commit()

    post = InstagramPost(id="p_orph", clip=clip, account=acc, caption="Orphan Test")
    session.add(post)
    session.commit()

    # Remove post from account collection
    acc.posts.remove(post)
    session.commit()

    # Post should be deleted as an orphan
    assert session.query(InstagramPost).filter_by(id="p_orph").count() == 0


def test_instagram_account_publishing_settings_persistence(sqlite_session):
    """Verify InstagramAccount publishing_settings JSON column persists and deserializes dictionary correctly."""
    from sqlalchemy.orm.attributes import flag_modified

    session = sqlite_session
    acc = InstagramAccount(
        id="acc_settings_test_01",
        ig_user_id="ig_settings_12345",
        fb_page_id="fb_settings_12345",
        username="settings_tester",
        encrypted_access_token="encrypted_secret_token",
        publishing_settings={
            "default_share_to_feed": True,
            "auto_publish_enabled": False,
            "custom_hashtags": ["#gaming", "#reels", "#clipforge"],
            "feed_visibility": "feed_and_reels",
        },
    )
    session.add(acc)
    session.commit()

    # Expire session state and reload from SQLite
    session.expire_all()
    loaded = session.query(InstagramAccount).filter_by(id="acc_settings_test_01").first()
    assert loaded is not None
    assert loaded.publishing_settings is not None
    assert loaded.publishing_settings["default_share_to_feed"] is True
    assert loaded.publishing_settings["auto_publish_enabled"] is False
    assert loaded.publishing_settings["custom_hashtags"] == ["#gaming", "#reels", "#clipforge"]
    assert loaded.publishing_settings["feed_visibility"] == "feed_and_reels"

    # Test update and persistence
    loaded.publishing_settings["default_share_to_feed"] = False
    flag_modified(loaded, "publishing_settings")
    session.commit()

    session.expire_all()
    reloaded = session.query(InstagramAccount).filter_by(id="acc_settings_test_01").first()
    assert reloaded.publishing_settings["default_share_to_feed"] is False


# =============================================================================
# 3. ALEMBIC DAG & LINEAR HEAD VERIFICATION
# =============================================================================

def test_alembic_migration_metadata():
    """Verify migration script defines the required revision ID and down_revision."""
    assert migration_module.revision == "a7b8c9d0e1f2"
    assert migration_module.down_revision == "f2c3d4e5a6b7"
    assert hasattr(migration_module, "upgrade")
    assert hasattr(migration_module, "downgrade")


def test_alembic_single_linear_head():
    """Verify that Alembic history has exactly ONE linear head pointing to our new migration."""
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    alembic_ini_path = BASE_DIR / "backend" / "alembic.ini"
    assert alembic_ini_path.exists(), f"alembic.ini not found at {alembic_ini_path}"

    cfg = Config(str(alembic_ini_path))
    cfg.set_main_option("script_location", str(BASE_DIR / "backend" / "alembic"))
    script_dir = ScriptDirectory.from_config(cfg)

    heads = script_dir.get_heads()
    assert heads == ["b8c9d0e1f2a3"], f"Expected single linear head ['b8c9d0e1f2a3'], got {heads}"

    # Verify linear down_revision chain: b8c9d0e1f2a3 -> a7b8c9d0e1f2 -> f2c3d4e5a6b7 -> e6b08e7ccc8c
    rev = script_dir.get_revision("b8c9d0e1f2a3")
    assert rev is not None
    assert rev.down_revision == "a7b8c9d0e1f2"

    prev_rev = script_dir.get_revision("a7b8c9d0e1f2")
    assert prev_rev is not None
    assert prev_rev.down_revision == "f2c3d4e5a6b7"

    prev_prev_rev = script_dir.get_revision("f2c3d4e5a6b7")
    assert prev_prev_rev is not None
    assert prev_prev_rev.down_revision == "e6b08e7ccc8c"


def test_alembic_publishing_settings_migration_metadata():
    """Verify b8c9d0e1f2a3 migration script defines required revision ID and down_revision."""
    assert pub_migration_module.revision == "b8c9d0e1f2a3"
    assert pub_migration_module.down_revision == "a7b8c9d0e1f2"
    assert hasattr(pub_migration_module, "upgrade")
    assert hasattr(pub_migration_module, "downgrade")


# =============================================================================
# 4. ALEMBIC UPGRADE AND DOWNGRADE OPERATIONS
# =============================================================================

def test_alembic_upgrade_and_downgrade_operations(monkeypatch):
    """Verify upgrade() and downgrade() execute expected DDL commands in correct order."""
    created_tables = []
    created_indexes = []
    dropped_indexes = []
    dropped_tables = []

    monkeypatch.setattr(
        migration_module.op,
        "create_table",
        lambda name, *cols, **kw: created_tables.append({"name": name, "columns": [c.name for c in cols if hasattr(c, "name")]}),
    )
    monkeypatch.setattr(
        migration_module.op,
        "create_index",
        lambda name, table_name, columns, **kw: created_indexes.append({"name": name, "table": table_name, "columns": columns, **kw}),
    )
    monkeypatch.setattr(
        migration_module.op,
        "drop_index",
        lambda name, table_name=None, **kw: dropped_indexes.append({"name": name, "table": table_name}),
    )
    monkeypatch.setattr(
        migration_module.op,
        "drop_table",
        lambda name, **kw: dropped_tables.append(name),
    )

    # 1. Execute upgrade()
    migration_module.upgrade()

    assert len(created_tables) == 2
    assert created_tables[0]["name"] == "instagram_accounts"
    assert "ig_user_id" in created_tables[0]["columns"]
    assert "encrypted_access_token" in created_tables[0]["columns"]

    assert created_tables[1]["name"] == "instagram_posts"
    assert "clip_id" in created_tables[1]["columns"]
    assert "account_id" in created_tables[1]["columns"]
    assert "status" in created_tables[1]["columns"]

    idx_names = [idx["name"] for idx in created_indexes]
    assert "ix_instagram_accounts_ig_user_id" in idx_names
    assert "ix_instagram_accounts_is_active" in idx_names
    assert "ix_instagram_accounts_is_test" in idx_names
    assert "ix_instagram_posts_clip_id" in idx_names
    assert "ix_instagram_posts_account_id" in idx_names
    assert "ix_instagram_posts_status" in idx_names

    # 2. Execute downgrade()
    migration_module.downgrade()

    # Drop child table first, then parent table
    assert dropped_tables == ["instagram_posts", "instagram_accounts"]

    dropped_idx_names = [d["name"] for d in dropped_indexes]
    assert "ix_instagram_posts_status" in dropped_idx_names
    assert "ix_instagram_accounts_ig_user_id" in dropped_idx_names


def test_alembic_publishing_settings_upgrade_and_downgrade_operations(monkeypatch):
    """Verify b8c9d0e1f2a3 upgrade() and downgrade() execute expected DDL commands."""
    added_columns = []
    dropped_columns = []

    monkeypatch.setattr(
        pub_migration_module.op,
        "add_column",
        lambda table_name, column, **kw: added_columns.append({
            "table": table_name,
            "column": column.name,
            "type": type(column.type),
            "nullable": column.nullable,
        }),
    )
    monkeypatch.setattr(
        pub_migration_module.op,
        "drop_column",
        lambda table_name, column_name, **kw: dropped_columns.append({
            "table": table_name,
            "column": column_name,
        }),
    )

    # 1. Execute upgrade()
    pub_migration_module.upgrade()
    assert len(added_columns) == 1
    assert added_columns[0]["table"] == "instagram_accounts"
    assert added_columns[0]["column"] == "publishing_settings"
    assert added_columns[0]["type"] is JSON
    assert added_columns[0]["nullable"] is True

    # 2. Execute downgrade()
    pub_migration_module.downgrade()
    assert len(dropped_columns) == 1
    assert dropped_columns[0]["table"] == "instagram_accounts"
    assert dropped_columns[0]["column"] == "publishing_settings"


# =============================================================================
# 5. YOUTUBE MODELS FREEZE INVARIANT VERIFICATION
# =============================================================================

def test_youtube_models_freeze_invariant():
    """Verify Clip and YouTube-specific models have ZERO modifications or added relationships."""
    # Clip must have zero ORM relationships (unidirectional FK from InstagramPost only)
    clip_mapper = inspect(Clip)
    assert len(clip_mapper.relationships) == 0, f"Clip class must have 0 relationships, found {len(clip_mapper.relationships)}"

    # Check Channel model
    channel_mapper = inspect(Channel)
    assert "instagram_accounts" not in channel_mapper.relationships
    assert "instagram_posts" not in channel_mapper.relationships

    # Check PublishTarget model
    assert PublishTarget.__table__.c.privacy.default.arg == "private"
    assert str(PublishTarget.__table__.c.privacy.server_default.arg).strip("'\"") == "private"
    assert "instagram_account_id" not in PublishTarget.__table__.c

    # Check PublishRecord model
    assert "instagram_media_id" not in PublishRecord.__table__.c


# =============================================================================
# 6. ACCOUNT SETTINGS ROUTE VERIFICATION (PATCH /api/instagram/accounts/{id}/settings)
# =============================================================================

@pytest.mark.asyncio
async def test_api_patch_account_settings_success_and_not_found():
    """Verify PATCH /api/instagram/accounts/{account_id}/settings endpoint (200 success and 404 not found)."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Connect an account first
        suffix = uuid.uuid4().hex[:8]
        connect_payload = {
            "ig_user_id": f"ig_patch_{suffix}",
            "fb_page_id": f"fb_patch_{suffix}",
            "username": f"user_patch_{suffix}",
            "access_token": "mock_token_for_patch",
            "account_name": "Patch Test Account",
            "is_test": True,
        }
        res_connect = await client.post("/api/instagram/accounts/connect", json=connect_payload)
        assert res_connect.status_code == 201, f"Failed to connect account: {res_connect.text}"
        account_id = res_connect.json()["id"]

        # 2. Update settings via nested publishing_settings (200 OK)
        patch_payload = {
            "publishing_settings": {
                "default_share_to_feed": True,
                "auto_publish_enabled": False,
                "custom_hashtags": ["#awesome", "#reels"],
            }
        }
        patch_res = await client.patch(f"/api/instagram/accounts/{account_id}/settings", json=patch_payload)
        assert patch_res.status_code == 200, f"Expected 200 OK, got {patch_res.status_code}: {patch_res.text}"
        patch_data = patch_res.json()
        assert patch_data["status"] == "success"
        assert patch_data["account_id"] == account_id
        assert patch_data["publishing_settings"]["default_share_to_feed"] is True
        assert patch_data["publishing_settings"]["auto_publish_enabled"] is False
        assert patch_data["publishing_settings"]["custom_hashtags"] == ["#awesome", "#reels"]

        # 3. Update settings via top-level dictionary payload (merge test)
        patch_merge_payload = {
            "feed_visibility": "reels_only",
            "sends_cta_preset": "dm_share",
        }
        merge_res = await client.patch(f"/api/instagram/accounts/{account_id}/settings", json=patch_merge_payload)
        assert merge_res.status_code == 200
        merge_data = merge_res.json()
        assert merge_data["status"] == "success"
        assert merge_data["publishing_settings"]["default_share_to_feed"] is True
        assert merge_data["publishing_settings"]["feed_visibility"] == "reels_only"
        assert merge_data["publishing_settings"]["sends_cta_preset"] == "dm_share"

        # 4. 404 Not Found test with non-existent account ID
        non_existent_id = str(uuid.uuid4())
        not_found_res = await client.patch(f"/api/instagram/accounts/{non_existent_id}/settings", json={"publishing_settings": {}})
        assert not_found_res.status_code == 404
        assert f"Instagram account '{non_existent_id}' not found" in not_found_res.json()["detail"]
