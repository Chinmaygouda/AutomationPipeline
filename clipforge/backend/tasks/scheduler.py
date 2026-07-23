"""
scheduler.py
============
Background loop that checks for clips with publish_status='queued'
and publishes them when their scheduled time is reached.

After a successful upload, the performance tracker is scheduled to
start 5 minutes later (the tracker handles the delay internally).
"""

import asyncio
import logging
from datetime import datetime
from pathlib import Path

from sqlalchemy import select

from backend.models.database import AsyncSessionLocal
from backend.models.models import Clip
from backend.services.publisher import upload_short

# ── Logging setup ─────────────────────────────────────────────────────────────
logger = logging.getLogger("clipforge.scheduler")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(
        logging.Formatter(
            fmt="%(asctime)s  %(levelname)-8s  %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
    )
    logger.addHandler(_handler)
    logger.setLevel(logging.DEBUG)
    logger.propagate = False


async def run_auto_publisher():
    """
    Check the DB for queued clips whose scheduled time has arrived
    and publish them to YouTube.  Called periodically by the FastAPI
    lifespan background loop.
    """
    logger.debug("[AutoPublisher] Running scheduled publish check…")

    try:
        async with AsyncSessionLocal() as db:
            now = datetime.utcnow()
            result = await db.execute(
                select(Clip)
                .where(Clip.publish_status == "queued")
                .where(Clip.scheduled_at <= now)
            )
            clips = result.scalars().all()

            if not clips:
                logger.debug("[AutoPublisher] No clips ready to publish right now.")
                return

            logger.info(
                "[AutoPublisher] %d clip(s) ready to publish.", len(clips)
            )

            for clip in clips:
                logger.info(
                    "\n%s\n  [AutoPublisher] 🚀 Publishing: %s  (id=%s)\n%s",
                    "=" * 60, clip.title, clip.id, "=" * 60,
                )

                # ── Validate file ──────────────────────────────────────────
                if not clip.output_path or not Path(clip.output_path).exists():
                    logger.error(
                        "[AutoPublisher] ❌  File not found for clip %s — marking failed.",
                        clip.id,
                    )
                    clip.publish_status = "failed"
                    continue

                # ── Upload ─────────────────────────────────────────────────
                try:
                    publish_result = await asyncio.to_thread(
                        upload_short,
                        video_path=Path(clip.output_path),
                        title=clip.title,
                        description=clip.description or "",
                        thumbnail_path=Path(clip.thumbnail_path) if clip.thumbnail_path else None,
                        privacy="public",
                    )

                    clip.publish_status   = "published"
                    clip.youtube_short_id = publish_result["id"]
                    clip.published_at     = datetime.utcnow()

                    logger.info("[AutoPublisher] ✅  Upload successful!")
                    logger.info("[AutoPublisher]    YouTube ID : %s", publish_result["id"])
                    logger.info("[AutoPublisher]    URL        : %s", publish_result["url"])

                    # ── Schedule performance tracker (5-min delay inside) ──
                    try:
                        from backend.new_files.performance_tracker import start_tracking
                        task_id = start_tracking(clip.id, publish_result["id"])
                        logger.info(
                            "[AutoPublisher] ⏱  Performance tracker scheduled "
                            "(starts in 5 min).  task_id=%s",
                            task_id,
                        )
                    except Exception as tracker_err:
                        logger.warning(
                            "[AutoPublisher] ⚠  Tracker not started for %s: %s",
                            clip.id, tracker_err,
                        )

                except Exception as exc:
                    logger.error(
                        "[AutoPublisher] ❌  Publish failed for clip %s: %s",
                        clip.id, exc,
                    )
                    clip.publish_status = "failed"

            if clips:
                await db.commit()
                logger.info("[AutoPublisher] DB updated for %d clip(s).", len(clips))

    except Exception as exc:
        logger.error("[AutoPublisher] Unexpected error in publish loop: %s", exc)


async def run_tracker_job():
    """
    Check the DB tracking queue and run performance evaluations / optimizations
    for due videos. Called periodically by the FastAPI background scheduler.
    """
    from backend.services.realtime_tracker import run_realtime_tracker
    try:
        await run_realtime_tracker()
    except Exception as exc:
        logger.error("[TrackerJob] Unexpected error in realtime tracker: %s", exc)

