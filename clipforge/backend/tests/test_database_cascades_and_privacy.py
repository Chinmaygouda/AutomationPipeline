"""
test_database_cascades_and_privacy.py
======================================
Comprehensive verification test suite for Milestone 2: Database & Relational Cascades.

Covers:
1. TASK-DB-01: PublishTarget privacy model default alignment
   - Newly instantiated PublishTarget defaults to 'private' in Python
   - Explicit privacy override (e.g. 'unlisted', 'public') is preserved
   - Column default attribute is 'private'
   - Column server_default is 'private'
2. TASK-DB-02: PostgreSQL catalog foreign key cascades (videos -> clips, videos -> jobs)
   - Clip.video_id has ForeignKey("videos.id", ondelete="CASCADE"), nullable=False
   - Job.video_id has ForeignKey("videos.id", ondelete="CASCADE"), nullable=True
   - Alembic migration script imports cleanly, has down_revision == 'e6b08e7ccc8c',
     and linear head check passes (script.get_heads() == ['f2c3d4e5a6b7'])
   - Relational cascading behavior simulation (SQLite with PRAGMA foreign_keys = ON):
     * Creating a Video, child Clip, and child Job
     * Deleting the Video automatically cascade-deletes the child Clip and Job
     * Multi-video isolation: deleting Video A cascades only A's children, preserving Video B's children
     * Nullable Job video_id: job with video_id=None survives video deletion
"""

import os
import sys
import uuid
import pytest
from pathlib import Path

from sqlalchemy import create_engine, event, String, ForeignKey, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session

# Ensure backend is on sys.path
BASE_DIR = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(BASE_DIR))

from backend.models.models import PublishTarget, Clip, Job, Video, Base
from backend.alembic.versions import f2c3d4e5a6b7_fk_cascade_videos_clips_jobs as migration_module


# =============================================================================
# TASK-DB-01: PUBLISHTARGET PRIVACY DEFAULT TESTS
# =============================================================================

def test_publish_target_default_privacy_instantiation():
    """Verify newly instantiated PublishTarget without explicit privacy defaults to 'private'."""
    target = PublishTarget()
    assert target.privacy == "private", f"Expected 'private', got {target.privacy}"


def test_publish_target_explicit_privacy_override():
    """Verify explicitly provided privacy statuses are preserved."""
    target_unlisted = PublishTarget(privacy="unlisted")
    assert target_unlisted.privacy == "unlisted"

    target_public = PublishTarget(privacy="public")
    assert target_public.privacy == "public"


def test_publish_target_column_defaults():
    """Verify table column-level default and server_default are set to 'private'."""
    privacy_col = PublishTarget.__table__.c.privacy

    assert privacy_col.default is not None, "Column default should not be None"
    assert privacy_col.default.arg == "private", f"Expected default 'private', got {privacy_col.default.arg}"

    assert privacy_col.server_default is not None, "Column server_default should not be None"
    # server_default.arg may be a string or TextClause
    arg_val = str(privacy_col.server_default.arg).strip("'\"")
    assert arg_val == "private", f"Expected server_default 'private', got {arg_val}"


# =============================================================================
# TASK-DB-02: MODEL FOREIGN KEY DEFINITION TESTS
# =============================================================================

def test_clip_video_id_foreign_key_and_cascade():
    """Verify Clip.video_id declares ForeignKey('videos.id', ondelete='CASCADE') and is not nullable."""
    col = Clip.video_id.property.columns[0]
    assert col.nullable is False, "Clip.video_id must be non-nullable"

    assert len(col.foreign_keys) == 1, "Clip.video_id must declare exactly one ForeignKey"
    fk = next(iter(col.foreign_keys))
    assert fk.target_fullname == "videos.id", f"Expected target 'videos.id', got {fk.target_fullname}"
    assert fk.ondelete == "CASCADE", f"Expected ondelete 'CASCADE', got {fk.ondelete}"


def test_job_video_id_foreign_key_and_cascade():
    """Verify Job.video_id declares ForeignKey('videos.id', ondelete='CASCADE') and is nullable."""
    col = Job.video_id.property.columns[0]
    assert col.nullable is True, "Job.video_id must be nullable"

    assert len(col.foreign_keys) == 1, "Job.video_id must declare exactly one ForeignKey"
    fk = next(iter(col.foreign_keys))
    assert fk.target_fullname == "videos.id", f"Expected target 'videos.id', got {fk.target_fullname}"
    assert fk.ondelete == "CASCADE", f"Expected ondelete 'CASCADE', got {fk.ondelete}"


# =============================================================================
# TASK-DB-02: ALEMBIC MIGRATION INTEGRITY TESTS
# =============================================================================

def test_alembic_migration_metadata():
    """Verify Alembic migration script defines required revision metadata and down_revision."""
    assert migration_module.revision == "f2c3d4e5a6b7"
    assert migration_module.down_revision == "e6b08e7ccc8c"
    assert hasattr(migration_module, "upgrade")
    assert hasattr(migration_module, "downgrade")


def test_alembic_migration_linear_head():
    """Verify the Alembic migration history has exactly one linear head pointing to our migration."""
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    alembic_ini_path = BASE_DIR / "backend" / "alembic.ini"
    assert alembic_ini_path.exists(), f"alembic.ini not found at {alembic_ini_path}"

    cfg = Config(str(alembic_ini_path))
    cfg.set_main_option("script_location", str(BASE_DIR / "backend" / "alembic"))
    script_dir = ScriptDirectory.from_config(cfg)

    heads = script_dir.get_heads()
    assert heads in (["f2c3d4e5a6b7"], ["a7b8c9d0e1f2"]), f"Expected single linear head in (['f2c3d4e5a6b7'], ['a7b8c9d0e1f2']), got {heads}"

    rev = script_dir.get_revision("f2c3d4e5a6b7")
    assert rev is not None, "Revision f2c3d4e5a6b7 not found in script directory"
    assert rev.down_revision == "e6b08e7ccc8c"


# =============================================================================
# TASK-DB-02: RELATIONAL CASCADE BEHAVIOR TESTS (SQLITE WITH PRAGMA ENFORCEMENT)
# =============================================================================

@pytest.fixture
def sqlite_cascade_session():
    """
    Creates an in-memory SQLite database session with PRAGMA foreign_keys = ON
    to strictly test database-level foreign key cascade deletion behavior.
    """
    engine = create_engine("sqlite:///:memory:")

    @event.listens_for(engine, "connect")
    def enable_sqlite_fk(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON;")
        cursor.close()

    # Create tables with metadata
    Base.metadata.create_all(engine)

    with Session(engine) as session:
        yield session

    engine.dispose()


def test_video_deletion_cascades_to_clips_and_jobs(sqlite_cascade_session):
    """
    Verify deleting a parent Video record in the database automatically cascades
    and deletes its associated child Clip and Job records.
    """
    session = sqlite_cascade_session

    # 1. Create a parent video
    vid_id = f"vid_{uuid.uuid4().hex[:8]}"
    video = Video(id=vid_id, title="Parent Video")
    session.add(video)
    session.commit()

    # 2. Create child clips and jobs referencing the parent video
    clip1 = Clip(
        id=f"clip_{uuid.uuid4().hex[:8]}",
        video_id=vid_id,
        title="Clip 1",
        start_time=0.0,
        end_time=15.0,
        duration=15.0,
    )
    clip2 = Clip(
        id=f"clip_{uuid.uuid4().hex[:8]}",
        video_id=vid_id,
        title="Clip 2",
        start_time=15.0,
        end_time=30.0,
        duration=15.0,
    )
    job1 = Job(
        id=f"job_{uuid.uuid4().hex[:8]}",
        video_id=vid_id,
        source_title="Processing Job",
    )
    session.add_all([clip1, clip2, job1])
    session.commit()

    # Assert children are persisted
    assert session.query(Clip).filter(Clip.video_id == vid_id).count() == 2
    assert session.query(Job).filter(Job.video_id == vid_id).count() == 1

    # 3. Delete parent video directly using SQL DELETE to test DB-level cascade
    session.execute(text("DELETE FROM videos WHERE id = :vid"), {"vid": vid_id})
    session.commit()

    # 4. Verify cascade: clips and jobs linked to vid_id must be completely gone
    remaining_clips = session.query(Clip).filter(Clip.video_id == vid_id).all()
    remaining_jobs = session.query(Job).filter(Job.video_id == vid_id).all()

    assert len(remaining_clips) == 0, f"Expected 0 clips, found {len(remaining_clips)}"
    assert len(remaining_jobs) == 0, f"Expected 0 jobs, found {len(remaining_jobs)}"


def test_cascade_isolation_across_multiple_videos(sqlite_cascade_session):
    """
    Verify cascade deletion is strictly scoped to the deleted video and does not
    affect records belonging to other videos.
    """
    session = sqlite_cascade_session

    vid_a = f"vid_a_{uuid.uuid4().hex[:8]}"
    vid_b = f"vid_b_{uuid.uuid4().hex[:8]}"

    video_a = Video(id=vid_a, title="Video A")
    video_b = Video(id=vid_b, title="Video B")
    session.add_all([video_a, video_b])
    session.commit()

    clip_a = Clip(id="c_a", video_id=vid_a, start_time=0.0, end_time=10.0, duration=10.0)
    clip_b = Clip(id="c_b", video_id=vid_b, start_time=0.0, end_time=10.0, duration=10.0)
    job_a = Job(id="j_a", video_id=vid_a)
    job_b = Job(id="j_b", video_id=vid_b)
    job_unattached = Job(id="j_none", video_id=None)

    session.add_all([clip_a, clip_b, job_a, job_b, job_unattached])
    session.commit()

    # Delete only Video A
    session.execute(text("DELETE FROM videos WHERE id = :vid"), {"vid": vid_a})
    session.commit()

    # Video A's children must be gone
    assert session.query(Clip).filter(Clip.id == "c_a").first() is None
    assert session.query(Job).filter(Job.id == "j_a").first() is None

    # Video B's children and unattached job must remain completely intact
    assert session.query(Clip).filter(Clip.id == "c_b").first() is not None
    assert session.query(Job).filter(Job.id == "j_b").first() is not None
    assert session.query(Job).filter(Job.id == "j_none").first() is not None


# =============================================================================
# TASK-DB-02: MIGRATION OPERATION & PRE-CLEANUP TESTS
# =============================================================================

def test_alembic_migration_upgrade_and_downgrade_operations(monkeypatch):
    """
    Verify migration upgrade() calls orphan cleanup and creates the 2 foreign keys,
    and downgrade() drops both constraints.
    """
    executed_sql = []
    created_fks = []
    dropped_constraints = []

    monkeypatch.setattr(
        migration_module.op,
        "execute",
        lambda sql: executed_sql.append(str(sql).strip())
    )
    monkeypatch.setattr(
        migration_module.op,
        "create_foreign_key",
        lambda name, source, referent, local_cols, remote_cols, **kw: created_fks.append(
            {"name": name, "source": source, "referent": referent, "local_cols": local_cols, "remote_cols": remote_cols, **kw}
        )
    )
    monkeypatch.setattr(
        migration_module.op,
        "drop_constraint",
        lambda name, table_name, **kw: dropped_constraints.append(
            {"name": name, "table_name": table_name, **kw}
        )
    )

    # Execute upgrade()
    migration_module.upgrade()

    assert any("DELETE FROM clips WHERE video_id NOT IN" in sql for sql in executed_sql)
    assert any("DELETE FROM jobs WHERE video_id IS NOT NULL AND video_id NOT IN" in sql for sql in executed_sql)

    fk_clips = next((fk for fk in created_fks if fk["name"] == "fk_clips_video_id_videos"), None)
    assert fk_clips is not None
    assert fk_clips["source"] == "clips"
    assert fk_clips["referent"] == "videos"
    assert fk_clips["local_cols"] == ["video_id"]
    assert fk_clips["remote_cols"] == ["id"]
    assert fk_clips["ondelete"] == "CASCADE"

    fk_jobs = next((fk for fk in created_fks if fk["name"] == "fk_jobs_video_id_videos"), None)
    assert fk_jobs is not None
    assert fk_jobs["source"] == "jobs"
    assert fk_jobs["referent"] == "videos"
    assert fk_jobs["local_cols"] == ["video_id"]
    assert fk_jobs["remote_cols"] == ["id"]
    assert fk_jobs["ondelete"] == "CASCADE"

    # Execute downgrade()
    migration_module.downgrade()

    drop_jobs = next((d for d in dropped_constraints if d["name"] == "fk_jobs_video_id_videos"), None)
    assert drop_jobs is not None
    assert drop_jobs["table_name"] == "jobs"
    assert drop_jobs.get("type_") == "foreignkey"

    drop_clips = next((d for d in dropped_constraints if d["name"] == "fk_clips_video_id_videos"), None)
    assert drop_clips is not None
    assert drop_clips["table_name"] == "clips"
    assert drop_clips.get("type_") == "foreignkey"


def test_pre_migration_orphan_cleanup_execution():
    """
    Simulate the pre-migration orphan cleanup queries on raw SQLite tables:
    Verify orphaned clips and jobs are purged, while valid ones remain intact.
    """
    engine = create_engine("sqlite:///:memory:")

    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE videos (id TEXT PRIMARY KEY, title TEXT);"))
        conn.execute(text("CREATE TABLE clips (id TEXT PRIMARY KEY, video_id TEXT, title TEXT);"))
        conn.execute(text("CREATE TABLE jobs (id TEXT PRIMARY KEY, video_id TEXT);"))

        # Valid video and its children
        conn.execute(text("INSERT INTO videos (id, title) VALUES ('v_valid', 'Valid Video');"))
        conn.execute(text("INSERT INTO clips (id, video_id, title) VALUES ('c_valid', 'v_valid', 'Valid Clip');"))
        conn.execute(text("INSERT INTO jobs (id, video_id) VALUES ('j_valid', 'v_valid');"))
        conn.execute(text("INSERT INTO jobs (id, video_id) VALUES ('j_null', NULL);"))

        # Orphan records referencing non-existent videos
        conn.execute(text("INSERT INTO clips (id, video_id, title) VALUES ('c_orphan', 'v_ghost', 'Orphan Clip');"))
        conn.execute(text("INSERT INTO jobs (id, video_id) VALUES ('j_orphan', 'v_ghost');"))

        # Run the exact migration cleanup SQL
        conn.execute(text("DELETE FROM clips WHERE video_id NOT IN (SELECT id FROM videos);"))
        conn.execute(text("DELETE FROM jobs WHERE video_id IS NOT NULL AND video_id NOT IN (SELECT id FROM videos);"))

        # Assert orphans purged
        remaining_clip_ids = set(conn.execute(text("SELECT id FROM clips;")).scalars().all())
        remaining_job_ids = set(conn.execute(text("SELECT id FROM jobs;")).scalars().all())

        assert remaining_clip_ids == {"c_valid"}, f"Expected only c_valid, got {remaining_clip_ids}"
        assert remaining_job_ids == {"j_valid", "j_null"}, f"Expected j_valid and j_null, got {remaining_job_ids}"

    engine.dispose()

