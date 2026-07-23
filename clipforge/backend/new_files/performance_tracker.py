"""
performance_tracker.py
======================
Phase 4 — Post-upload performance tracking.

Flow:
  1. Wait 5 minutes after upload (let YouTube process the video).
  2. Fetch stats from YouTube Data API v3.
  3. Compute engagement score (0-10).
  4. If score < 8  → trigger auto-optimizer (updates hashtags, description, title).
  5. Wait 5 minutes, then re-track (go to step 2).
  6. Repeat up to MAX_POLLS times or until score >= 8.

All activity is printed to the terminal so it is easy to follow and debug.
"""

import asyncio
import logging
import math
import uuid
from datetime import datetime, timezone
from typing import Dict

from backend.core.config import settings

# ── Logging setup ─────────────────────────────────────────────────────────────
# Use a dedicated logger that always outputs to the console.
logger = logging.getLogger("clipforge.tracker")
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


# ── Config (overridable via env vars for quick testing) ──────────────────────
import os
INITIAL_WAIT_SECONDS   = int(os.getenv("TRACKER_INITIAL_WAIT_SECONDS", str(5 * 60)))   # default 5 min
RECHECK_WAIT_SECONDS   = int(os.getenv("TRACKER_RECHECK_WAIT_SECONDS",  str(5 * 60)))   # default 5 min
ENGAGEMENT_THRESHOLD   = 8.0
MAX_POLLS              = int(os.getenv("TRACKER_MAX_POLLS", "10"))

print(
    f"[Tracker] Config → initial_wait={INITIAL_WAIT_SECONDS}s  "
    f"recheck_wait={RECHECK_WAIT_SECONDS}s  max_polls={MAX_POLLS}",
    flush=True,
)

# ── In-memory task registry ───────────────────────────────────────────────────
_active_tasks: Dict[str, asyncio.Task] = {}


# ── Engagement score formula ──────────────────────────────────────────────────
def compute_engagement_score(view_count: int, like_count: int, comment_count: int) -> float:
    """
    Simple engagement score (0–10).
      • view_pts      → log-scale, up to 5 pts  (5 pts at ~100 k views)
      • like_ratio    → up to 3 pts
      • comment_ratio → up to 2 pts
    """
    if view_count == 0:
        return 0.0
    view_pts      = min(math.log10(view_count + 1) * 1.0, 5.0)
    like_ratio    = min(like_count    / view_count, 0.3) * 10.0
    comment_ratio = min(comment_count / view_count, 0.2) * 10.0
    return round(min(view_pts + like_ratio + comment_ratio, 10.0), 2)


# ── YouTube API helpers ───────────────────────────────────────────────────────
def _fetch_video_stats(youtube_video_id: str) -> dict:
    """Fetch view/like/comment counts from YouTube Data API v3 (synchronous)."""
    from backend.services.publisher import get_youtube_client
    yt   = get_youtube_client()
    resp = yt.videos().list(part="statistics", id=youtube_video_id).execute()
    items = resp.get("items", [])
    if not items:
        raise RuntimeError(f"YouTube video '{youtube_video_id}' not found or not accessible.")
    stats = items[0].get("statistics", {})
    return {
        "view_count":    int(stats.get("viewCount",    0)),
        "like_count":    int(stats.get("likeCount",    0)),
        "comment_count": int(stats.get("commentCount", 0)),
    }


def _persist_analytics_sqlite(video_id: str, stats: dict, score: float):
    """Write an analytics snapshot to the SQLite DB (sync, no ORM)."""
    import sqlite3
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    conn.execute(
        """INSERT INTO video_analytics
               (video_id, view_count, like_count, comment_count, view_score, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (
            video_id,
            stats["view_count"],
            stats["like_count"],
            stats["comment_count"],
            score,
            datetime.now(timezone.utc).isoformat(),
        ),
    )
    conn.commit()
    conn.close()


# ── Banner helpers ────────────────────────────────────────────────────────────
def _banner(title: str):
    width = 60
    logger.info("=" * width)
    logger.info("  %s", title.center(width - 4))
    logger.info("=" * width)


def _section(label: str):
    logger.info("── %s %s", label, "─" * max(0, 56 - len(label)))


# ── Core tracking coroutine ───────────────────────────────────────────────────
# ── Public API ─────────────────────────────────────────────────────────────────
def start_tracking(video_id: str, youtube_video_id: str) -> str:
    """
    Stubbed start_tracking: instead of starting the old continuous polling loop,
    it inserts a row into video_tracking_queue for the new timestamp-based tracker.
    """
    import sqlite3
    import uuid
    from datetime import datetime, timedelta

    task_id = str(uuid.uuid4())
    try:
        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        # Ensure table exists
        conn.execute(
            """CREATE TABLE IF NOT EXISTS video_tracking_queue (
                id TEXT PRIMARY KEY,
                clip_id TEXT NOT NULL,
                youtube_video_id TEXT NOT NULL,
                uploaded_at TEXT NOT NULL,
                next_check_at TEXT NOT NULL,
                optimization_attempts INTEGER DEFAULT 0,
                last_score REAL,
                status TEXT DEFAULT 'active'
            )"""
        )
        conn.commit()

        # Check if already in queue
        existing = conn.execute(
            "SELECT id FROM video_tracking_queue WHERE clip_id=? AND youtube_video_id=? LIMIT 1",
            (video_id, youtube_video_id)
        ).fetchone()

        if not existing:
            now = datetime.utcnow()
            next_check = now + timedelta(hours=2)  # Default: 2 hours after upload
            conn.execute(
                """INSERT INTO video_tracking_queue
                       (id, clip_id, youtube_video_id, uploaded_at, next_check_at, optimization_attempts, status)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    task_id,
                    video_id,
                    youtube_video_id,
                    now.isoformat(),
                    next_check.isoformat(),
                    0,
                    "active"
                )
            )
            conn.commit()
            logger.info("[Tracker] (new tracker) Inserted %s to tracking queue (next check: %s)", video_id, next_check.isoformat())
        else:
            task_id = existing[0]
            logger.info("[Tracker] (new tracker) Video %s already exists in tracking queue", video_id)
        conn.close()
    except Exception as e:
        logger.error("[Tracker] Failed to insert tracking entry: %s", e)

    return task_id


def cancel_tracking(task_id: str) -> bool:
    """Cancel an active tracking task in the queue."""
    import sqlite3
    try:
        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE video_tracking_queue SET status='stopped' WHERE id=? OR clip_id=?",
            (task_id, task_id)
        )
        updated = cursor.rowcount > 0
        conn.commit()
        conn.close()
        if updated:
            logger.info("[Tracker] Cancelled tracking for task_id/clip_id=%s", task_id)
            return True
    except Exception as e:
        logger.error("[Tracker] Failed to cancel tracking for %s: %s", task_id, e)
    return False


def list_active_trackers() -> list:
    """Return a list of active trackers from the database."""
    import sqlite3
    trackers = []
    try:
        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, status FROM video_tracking_queue WHERE status IN ('active', 'optimized_once')"
        )
        rows = cursor.fetchall()
        conn.close()
        for r in rows:
            trackers.append({"task_id": r[0], "done": False})
    except Exception as e:
        logger.error("[Tracker] Failed to list active trackers: %s", e)
    return trackers

