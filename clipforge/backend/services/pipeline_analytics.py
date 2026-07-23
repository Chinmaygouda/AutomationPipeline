import logging
import sqlite3
import uuid
from datetime import datetime
from backend.core.config import settings

logger = logging.getLogger("clipforge.pipeline_analytics")

# Typical thresholds in ms (log warning if exceeded)
THRESHOLDS_MS = {
    "video download": 180000,  # 3 min
    "transcription": 120000,  # 2 min
    "scene detection": 120000,  # 2 min
    "clip scoring": 60000,  # 1 min
    "metadata generation": 30000,  # 30 s
    "seo analysis": 5000,  # 5 s
    "ffmpeg processing": 180000,  # 3 min
    "upload": 300000,  # 5 min
    "optimization": 30000,  # 30 s
    "tracker execution": 30000,  # 30 s
}


def start_phase(clip_id: str, phase_name: str) -> datetime:
    """Marks the start of a pipeline phase."""
    now = datetime.utcnow()
    logger.info(
        f"[PipelineAnalytics] Phase '{phase_name}' started for clip_id={clip_id} at {now.isoformat()}"
    )
    return now


def complete_phase(
    clip_id: str,
    phase_name: str,
    started_at: datetime,
    success: bool = True,
    error_message: str = None,
) -> int:
    """Marks the completion of a pipeline phase, calculates duration, and records metrics."""
    completed_at = datetime.utcnow()
    duration_delta = completed_at - started_at
    duration_ms = int(duration_delta.total_seconds() * 1000)

    logger.info(
        f"[PipelineAnalytics] Phase '{phase_name}' completed for clip_id={clip_id} in {duration_ms} ms. "
        f"Success: {success}"
        + (f" | Error: {error_message}" if error_message else "")
    )

    # Log warning if threshold exceeded
    threshold = THRESHOLDS_MS.get(phase_name)
    if threshold and duration_ms > threshold:
        logger.warning(
            f"[PipelineAnalytics] ⚠ SLOW PHASE detected: '{phase_name}' took {duration_ms} ms (threshold: {threshold} ms)"
        )

    # Store in database
    try:
        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        # Ensure table exists
        conn.execute(
            """CREATE TABLE IF NOT EXISTS pipeline_metrics (
                id TEXT PRIMARY KEY,
                clip_id TEXT NOT NULL,
                phase_name TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT NOT NULL,
                duration_ms INTEGER NOT NULL,
                success INTEGER NOT NULL,
                error_message TEXT
            )"""
        )
        conn.commit()

        conn.execute(
            """INSERT INTO pipeline_metrics
               (id, clip_id, phase_name, started_at, completed_at, duration_ms, success, error_message)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                str(uuid.uuid4()),
                clip_id,
                phase_name,
                started_at.isoformat(),
                completed_at.isoformat(),
                duration_ms,
                1 if success else 0,
                error_message,
            ),
        )
        conn.commit()
        conn.close()
    except Exception as db_err:
        logger.error(f"[PipelineAnalytics] DB write error: {db_err}")

    return duration_ms
