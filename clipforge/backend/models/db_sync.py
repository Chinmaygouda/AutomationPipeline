import sqlite3
from datetime import datetime
from backend.core.config import settings

def get_connection():
    return sqlite3.connect(str(settings.DB_PATH), timeout=30)

def create_job_sync(job_id: str, source_url: str) -> None:
    """Insert a Job row synchronously via sqlite3 so the Celery task can update it."""
    conn = get_connection()
    now = datetime.utcnow().isoformat()
    conn.execute(
        """
        INSERT INTO jobs (id, status, progress, current_step, source_url, source_title, created_at, updated_at)
        VALUES (?, 'pending', 0, 'Queued', ?, ?, ?, ?)
        """,
        (job_id, source_url, source_url, now, now),
    )
    conn.commit()
    conn.close()

def update_job_sync(job_id: str, status: str, progress: int, step: str, error: str = None):
    """Synchronous DB update for job status (runs inside Celery worker)."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        """UPDATE jobs SET status=?, progress=?, current_step=?, error_message=?, updated_at=?
           WHERE id=?""",
        (status, progress, step, error, datetime.utcnow().isoformat(), job_id)
    )
    conn.commit()
    conn.close()

def update_job_title_sync(job_id: str, source_title: str):
    """Update just the source_title of a job (called once we know the real video title)."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        "UPDATE jobs SET source_title=?, updated_at=? WHERE id=?",
        (source_title, datetime.utcnow().isoformat(), job_id)
    )
    conn.commit()
    conn.close()

def link_job_video_sync(job_id: str, video_id: str):
    """Link a Job row to the Video record it produced (fills in the video_id FK)."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        "UPDATE jobs SET video_id=?, updated_at=? WHERE id=?",
        (video_id, datetime.utcnow().isoformat(), job_id)
    )
    conn.commit()
    conn.close()

def create_video_record(video_id: str, title: str, youtube_url: str, youtube_id: str, local_path: str, duration: float, channel_id: str = None):
    """Create a new Video record synchronously."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        """INSERT OR IGNORE INTO videos (id, title, youtube_url, youtube_id, local_path, duration, channel_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (video_id, title, youtube_url, youtube_id, local_path, duration, channel_id, datetime.utcnow().isoformat())
    )
    conn.commit()
    conn.close()

def save_clip_record(clip_id: str, video_id: str, title: str, start: float, end: float,
                      duration: float, score: float, output_path: str, thumbnail_path: str,
                      transcript_segment: str, caption: str = None):
    """Save a generated Clip record synchronously."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        """INSERT INTO clips (id, video_id, title, start_time, end_time, duration, score,
           output_path, thumbnail_path, transcript_segment, caption, publish_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)""",
        (clip_id, video_id, title, start, end, duration, score,
         output_path, thumbnail_path, transcript_segment, caption, datetime.utcnow().isoformat())
    )
    conn.commit()
    conn.close()

def increment_channel_clips_generated(channel_id: str, count: int):
    """Increment the clips_generated count of a monitored Channel synchronously."""
    conn = get_connection()
    cur = conn.cursor()
    cur.execute(
        "UPDATE channels SET clips_generated = clips_generated + ?, last_checked_at = ? WHERE id = ?",
        (count, datetime.utcnow().isoformat(), channel_id)
    )
    conn.commit()
    conn.close()


def save_clip_metadata(
    clip_id: str,
    title: str,
    description: str,
    tags_json: str,
    pinned_comment: str,
    srt_path: str = None,
) -> None:
    """Save LLM-generated metadata for a clip and mark it as ready for review."""
    conn = get_connection()
    conn.execute(
        """UPDATE clips SET
            title=?, description=?, tags=?, pinned_comment=?,
            srt_path=?, metadata_status='ready'
           WHERE id=?""",
        (title, description, tags_json, pinned_comment, srt_path, clip_id)
    )
    conn.commit()
    conn.close()


def get_clip_metadata(clip_id: str) -> dict | None:
    """Fetch a clip's full metadata for review or publishing."""
    conn = get_connection()
    row = conn.execute(
        """SELECT id, video_id, title, description, tags, pinned_comment,
                  srt_path, metadata_status, output_path, thumbnail_path,
                  privacy, made_for_kids, category, license,
                  publish_status, youtube_short_id
           FROM clips WHERE id=?""",
        (clip_id,)
    ).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "id": row[0], "video_id": row[1], "title": row[2],
        "description": row[3], "tags": row[4], "pinned_comment": row[5],
        "srt_path": row[6], "metadata_status": row[7],
        "output_path": row[8], "thumbnail_path": row[9],
        "privacy": row[10], "made_for_kids": row[11],
        "category": row[12], "license": row[13],
        "publish_status": row[14], "youtube_short_id": row[15],
    }

