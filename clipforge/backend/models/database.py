from datetime import datetime
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from backend.core.config import settings


engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    connect_args={"check_same_thread": False},
)

from sqlalchemy import event

@event.listens_for(engine.sync_engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA synchronous=NORMAL;")
    cursor.close()

AsyncSessionLocal = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


async def init_db():
    from sqlalchemy import text
    async with engine.begin() as conn:
        await conn.execute(text("PRAGMA journal_mode=WAL;"))
        await conn.execute(text("PRAGMA synchronous=NORMAL;"))
        await conn.run_sync(Base.metadata.create_all)
        # Attempt to add Phase 5 column to existing schema
        try:
            await conn.execute(text("ALTER TABLE videos ADD COLUMN auto_optimize BOOLEAN DEFAULT 1;"))
        except Exception:
            pass  # Ignore if it already exists


async def cleanup_orphaned_jobs():
    """
    On startup: report any jobs that were mid-flight when the server last crashed.
    We do NOT auto-fail them — the worker will re-pick them up or the user can cancel manually.
    """
    from backend.models.models import Job, JobStatus
    from sqlalchemy import select
    async with AsyncSessionLocal() as session:
        try:
            terminal = [JobStatus.DONE.value, JobStatus.FAILED.value]
            result = await session.execute(
                select(Job).where(Job.status.not_in(terminal))
            )
            orphans = result.scalars().all()
            if orphans:
                print(f"[ClipForge] Startup: {len(orphans)} job(s) were mid-flight when server last stopped.")
                for j in orphans:
                    print(f"  → {j.id[:8]}... status={j.status} title={j.source_title or j.source_url or 'unknown'}")
            else:
                print("[ClipForge] Startup: no orphaned jobs found.")
        except Exception as e:
            print(f"[ClipForge] Failed to check orphaned jobs on startup: {e}")

