import asyncio
import json
import logging
import sqlite3
import uuid
from datetime import datetime, timedelta
from backend.core.config import settings
from backend.new_files.performance_tracker import (
    compute_engagement_score,
    _fetch_video_stats,
    _persist_analytics_sqlite,
)
from backend.new_files.auto_optimizer import run_single_optimization
from backend.services.pipeline_analytics import start_phase, complete_phase

logger = logging.getLogger("clipforge.realtime_tracker")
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


# ── Optimization Context Helpers ───────────────────────────────────────────────

def _get_optimization_context(conn: sqlite3.Connection, clip_id: str) -> dict:
    """Fetch existing optimization context for a clip, or return empty defaults."""
    try:
        row = conn.execute(
            """SELECT previous_titles, previous_descriptions, previous_hashtags,
                      optimization_attempt, optimization_reason, previous_scores
               FROM optimization_context WHERE clip_id = ? LIMIT 1""",
            (clip_id,)
        ).fetchone()
        if row:
            return {
                "previous_titles": json.loads(row[0] or "[]"),
                "previous_descriptions": json.loads(row[1] or "[]"),
                "previous_hashtags": json.loads(row[2] or "[]"),
                "optimization_attempt": row[3],
                "optimization_reason": row[4],
                "previous_scores": json.loads(row[5] or "[]"),
            }
    except Exception as e:
        logger.error(f"[RealTimeTracker] get optimization_context error: {e}")
    return {
        "previous_titles": [],
        "previous_descriptions": [],
        "previous_hashtags": [],
        "optimization_attempt": 0,
        "optimization_reason": "",
        "previous_scores": [],
    }


def _update_optimization_context(
    conn: sqlite3.Connection,
    clip_id: str,
    new_title: str,
    new_description: str,
    new_hashtags: list,
    attempt: int,
    score: float,
    reason: str,
):
    """Upsert the optimization context for a clip after each attempt."""
    try:
        # Fetch existing data first
        ctx = _get_optimization_context(conn, clip_id)
        titles = ctx["previous_titles"] + [new_title]
        descs = ctx["previous_descriptions"] + [new_description]
        tags = ctx["previous_hashtags"] + [new_hashtags]
        scores = ctx["previous_scores"] + [score]

        existing = conn.execute(
            "SELECT id FROM optimization_context WHERE clip_id = ? LIMIT 1", (clip_id,)
        ).fetchone()

        if existing:
            conn.execute(
                """UPDATE optimization_context SET
                       previous_titles = ?, previous_descriptions = ?, previous_hashtags = ?,
                       optimization_attempt = ?, optimization_reason = ?, previous_scores = ?
                   WHERE clip_id = ?""",
                (
                    json.dumps(titles),
                    json.dumps(descs),
                    json.dumps(tags),
                    attempt,
                    reason,
                    json.dumps(scores),
                    clip_id,
                ),
            )
        else:
            conn.execute(
                """INSERT INTO optimization_context
                       (id, clip_id, previous_titles, previous_descriptions, previous_hashtags,
                        optimization_attempt, optimization_reason, previous_scores, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(uuid.uuid4()),
                    clip_id,
                    json.dumps(titles),
                    json.dumps(descs),
                    json.dumps(tags),
                    attempt,
                    reason,
                    json.dumps(scores),
                    datetime.utcnow().isoformat(),
                ),
            )
        conn.commit()
        logger.info(f"[RealTimeTracker] Updated optimization_context for clip_id={clip_id} (attempt={attempt})")
    except Exception as e:
        logger.error(f"[RealTimeTracker] Failed to update optimization_context: {e}")


def _ensure_tables(conn: sqlite3.Connection):
    """Create required tables if they don't exist yet."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS video_tracking_queue (
            id TEXT PRIMARY KEY,
            clip_id TEXT NOT NULL,
            youtube_video_id TEXT NOT NULL,
            uploaded_at TEXT NOT NULL,
            next_check_at TEXT NOT NULL,
            optimization_attempts INTEGER DEFAULT 0,
            last_score REAL,
            status TEXT DEFAULT 'active'
        );
        CREATE TABLE IF NOT EXISTS optimization_context (
            id TEXT PRIMARY KEY,
            clip_id TEXT NOT NULL,
            previous_titles TEXT DEFAULT '[]',
            previous_descriptions TEXT DEFAULT '[]',
            previous_hashtags TEXT DEFAULT '[]',
            optimization_attempt INTEGER DEFAULT 0,
            optimization_reason TEXT DEFAULT '',
            previous_scores TEXT DEFAULT '[]',
            created_at TEXT NOT NULL
        );
        """
    )
    conn.commit()


# ── Main Tracker ───────────────────────────────────────────────────────────────

async def run_realtime_tracker():
    """
    Scans the video_tracking_queue for any due checks (next_check_at <= now)
    where status is 'active' or 'optimized_once'.
    Runs every 1 minute via APScheduler.
    Stores and reuses optimization_context to avoid repeated metadata generation.
    """
    tracker_start = start_phase("system", "tracker execution")
    logger.info("[RealTimeTracker] Scanning video_tracking_queue for due videos...")

    # Connect to database
    try:
        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        _ensure_tables(conn)
    except Exception as e:
        logger.error(f"[RealTimeTracker] DB Init error: {e}")
        complete_phase("system", "tracker execution", tracker_start, success=False, error_message=str(e))
        return

    now = datetime.utcnow()
    now_iso = now.isoformat()

    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, clip_id, youtube_video_id, uploaded_at, next_check_at, optimization_attempts, last_score, status
               FROM video_tracking_queue
               WHERE status IN ('active', 'optimized_once') AND next_check_at <= ?""",
            (now_iso,),
        )
        due_videos = cursor.fetchall()
    except Exception as e:
        logger.error(f"[RealTimeTracker] SELECT error: {e}")
        conn.close()
        complete_phase("system", "tracker execution", tracker_start, success=False, error_message=str(e))
        return

    if not due_videos:
        logger.info("[RealTimeTracker] No due videos to track in this run.")
        conn.close()
        complete_phase("system", "tracker execution", tracker_start)
        return

    logger.info(f"[RealTimeTracker] Found {len(due_videos)} due video(s) to process.")

    for row in due_videos:
        db_id, clip_id, youtube_video_id, uploaded_at, next_check_at, attempts, last_score, status = row
        logger.info(
            f"[RealTimeTracker] Processing clip_id={clip_id} "
            f"(yt={youtube_video_id}, status={status}, attempts={attempts})"
        )

        # 1. Fetch stats
        stats_start = start_phase(clip_id, "tracker execution")
        try:
            stats = await asyncio.get_event_loop().run_in_executor(
                None, _fetch_video_stats, youtube_video_id
            )
        except Exception as exc:
            logger.warning(
                f"[RealTimeTracker] Fetch stats failed for yt={youtube_video_id}: {exc}. Using zero values."
            )
            stats = {"view_count": 0, "like_count": 0, "comment_count": 0}

        # 2. Compute engagement score
        score = compute_engagement_score(
            stats["view_count"], stats["like_count"], stats["comment_count"]
        )
        logger.info(
            f"[RealTimeTracker] Stats for {youtube_video_id}: "
            f"views={stats['view_count']} likes={stats['like_count']} "
            f"comments={stats['comment_count']} score={score}"
        )
        complete_phase(clip_id, "tracker execution", stats_start)

        # 3. Persist analytics snapshot locally
        try:
            await asyncio.get_event_loop().run_in_executor(
                None, _persist_analytics_sqlite, clip_id, stats, score
            )
        except Exception as db_err:
            logger.error(f"[RealTimeTracker] Failed to persist analytics for {clip_id}: {db_err}")

        # 4. Load existing optimization_context for this clip (to avoid repeated metadata)
        opt_ctx = _get_optimization_context(conn, clip_id)

        # 5. Decision logic
        new_status = status
        new_attempts = attempts
        new_next_check_at = next_check_at

        if score >= 8.0:
            logger.info(f"[RealTimeTracker] 🎉 Score {score} >= 8.0 for clip_id={clip_id}. Mark COMPLETED.")
            new_status = "completed"
        elif attempts == 0:
            logger.info(
                f"[RealTimeTracker] 🔴 Score {score} < 8.0 for clip_id={clip_id}. "
                f"Triggering optimization #1..."
            )
            opt_start = start_phase(clip_id, "optimization")
            try:
                new_meta = await run_single_optimization(
                    clip_id, youtube_video_id, score, poll_num=1, opt_ctx=opt_ctx
                )
            except Exception as opt_exc:
                logger.error(f"[RealTimeTracker] Optimization #1 error: {opt_exc}")
                new_meta = {}
                complete_phase(clip_id, "optimization", opt_start, success=False, error_message=str(opt_exc))
            else:
                complete_phase(clip_id, "optimization", opt_start)
                # Store context
                _update_optimization_context(
                    conn, clip_id,
                    new_title=new_meta.get("title", ""),
                    new_description=new_meta.get("description", ""),
                    new_hashtags=new_meta.get("hashtags", []),
                    attempt=1,
                    score=score,
                    reason=f"score {score} < 8.0 after 2hr",
                )

            new_attempts = 1
            new_status = "optimized_once"
            new_next_check_at = (now + timedelta(hours=4)).isoformat()

        elif attempts == 1:
            logger.info(
                f"[RealTimeTracker] 🔴 Score {score} < 8.0 for clip_id={clip_id}. "
                f"Triggering optimization #2 (final)..."
            )
            opt_start = start_phase(clip_id, "optimization")
            try:
                new_meta = await run_single_optimization(
                    clip_id, youtube_video_id, score, poll_num=2, opt_ctx=opt_ctx
                )
            except Exception as opt_exc:
                logger.error(f"[RealTimeTracker] Optimization #2 error: {opt_exc}")
                new_meta = {}
                complete_phase(clip_id, "optimization", opt_start, success=False, error_message=str(opt_exc))
            else:
                complete_phase(clip_id, "optimization", opt_start)
                _update_optimization_context(
                    conn, clip_id,
                    new_title=new_meta.get("title", ""),
                    new_description=new_meta.get("description", ""),
                    new_hashtags=new_meta.get("hashtags", []),
                    attempt=2,
                    score=score,
                    reason=f"score {score} < 8.0 after 4hr — final attempt",
                )

            new_attempts = 2
            new_status = "stopped"

        # 6. Update queue row
        try:
            conn.execute(
                """UPDATE video_tracking_queue
                   SET status = ?, next_check_at = ?, optimization_attempts = ?, last_score = ?
                   WHERE id = ?""",
                (new_status, new_next_check_at, new_attempts, score, db_id),
            )
            conn.commit()
            logger.info(
                f"[RealTimeTracker] DB Updated for clip_id={clip_id}: "
                f"status={new_status}, attempts={new_attempts}, next_check={new_next_check_at}"
            )
        except Exception as db_err:
            logger.error(f"[RealTimeTracker] Failed to update DB for clip_id={clip_id}: {db_err}")

    conn.close()
    complete_phase("system", "tracker execution", tracker_start)
    logger.info("[RealTimeTracker] Done processing due videos.")
