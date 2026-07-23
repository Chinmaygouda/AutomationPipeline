"""
ClipForge — FastAPI Main Application
"""
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from backend.models.database import init_db, cleanup_orphaned_jobs, AsyncSessionLocal
from backend.core.config import settings
from backend.api.routes import videos, clips, jobs, channels, publish, analytics
from backend.core.diagnostics import run_diagnostics


# ── Scheduler ──────────────────────────────────────────────────────────────
scheduler = AsyncIOScheduler()


async def scheduled_channel_check():
    """Run every N minutes to check monitored channels."""
    from backend.services.channel_monitor import run_channel_monitor
    async with AsyncSessionLocal() as db:
        await run_channel_monitor(db)


async def scheduled_publish_check():
    """Run every minute to check for scheduled clips and publish them."""
    from backend.tasks.scheduler import run_auto_publisher
    await run_auto_publisher()


async def scheduled_tracker_check():
    """Run every minute to run the real-time delayed optimization check."""
    from backend.tasks.scheduler import run_tracker_job
    await run_tracker_job()


# ── App Lifespan ────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup diagnostics (Issue 10)
    print("[ClipForge] Running pre-flight diagnostics check...")
    diag_results = run_diagnostics()
    if diag_results["issues"]:
        print("[ClipForge] WARNING: Diagnostic issues found during startup:")
        for issue in diag_results["issues"]:
            print(f"  - {issue}")
    else:
        print("[ClipForge] Startup diagnostics passed successfully.")

    await init_db()
    print(f"[ClipForge] Database initialized at {settings.DB_PATH}")
    
    await cleanup_orphaned_jobs()

    scheduler.add_job(
        scheduled_channel_check,
        "interval",
        minutes=settings.CHANNEL_CHECK_INTERVAL_MINUTES,
        id="channel_monitor",
        replace_existing=True,
    )

    scheduler.add_job(
        scheduled_publish_check,
        "interval",
        minutes=1,
        id="auto_publisher",
        replace_existing=True,
    )

    scheduler.add_job(
        scheduled_tracker_check,
        "interval",
        minutes=1,
        id="realtime_tracker",
        replace_existing=True,
    )
    
    scheduler.start()
    print(f"[ClipForge] Channel monitor scheduled every {settings.CHANNEL_CHECK_INTERVAL_MINUTES} min")
    print("[ClipForge] Auto-publisher scheduled every 1 min")
    print("[ClipForge] Real-time delayed tracker scheduled every 1 min")

    yield

    # Shutdown
    scheduler.shutdown(wait=False)
    print("[ClipForge] Scheduler stopped")


# ── App Instance ────────────────────────────────────────────────────────────
app = FastAPI(
    title="ClipForge API",
    description="AI-Powered YouTube Automation Platform",
    version=settings.VERSION,
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
)

# ── CORS ────────────────────────────────────────────────────────────────────
# Ensure CORS_ORIGINS is a list
cors_origins = settings.CORS_ORIGINS
if isinstance(cors_origins, str):
    cors_origins = [origins.strip() for origins in cors_origins.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# ── Routers ─────────────────────────────────────────────────────────────────
app.include_router(videos.router)
app.include_router(clips.router)
app.include_router(jobs.router)
app.include_router(channels.router)
app.include_router(publish.router)
app.include_router(analytics.router)   # Phase 4 — performance tracking

# ── Static Files (output videos/thumbnails) ─────────────────────────────────
app.mount("/outputs", StaticFiles(directory=str(settings.OUTPUT_DIR)), name="outputs")
app.mount("/uploads", StaticFiles(directory=str(settings.UPLOAD_DIR)), name="uploads")


# ── Health Check ────────────────────────────────────────────────────────────
@app.get("/api/health")
async def health():
    diag_results = run_diagnostics()
    return {
        "status": "ok",
        "version": settings.VERSION,
        "app": settings.APP_NAME,
        "diagnostics": diag_results,
    }


@app.get("/api/stats")
async def stats():
    """Dashboard stats."""
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH))
    cur = conn.cursor()
    videos_count = cur.execute("SELECT COUNT(*) FROM videos").fetchone()[0]
    clips_count = cur.execute("SELECT COUNT(*) FROM clips").fetchone()[0]
    published_count = cur.execute("SELECT COUNT(*) FROM clips WHERE publish_status='published'").fetchone()[0]
    channels_count = cur.execute("SELECT COUNT(*) FROM channels WHERE is_active=1").fetchone()[0]
    conn.close()
    return {
        "total_videos": videos_count,
        "total_clips": clips_count,
        "published_clips": published_count,
        "active_channels": channels_count,
    }
