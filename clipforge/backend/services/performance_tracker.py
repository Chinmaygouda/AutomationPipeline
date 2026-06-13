"""
Performance Tracker — polls YouTube Analytics every 12h for 3 days after upload.

ViewScore formula:
  engagement_rate = ((likes + comments) / views) * 100
  ViewScore = (views/100) + (likes/10) + (comments/5) + (engagement_rate * 5)
"""
import sqlite3
from datetime import datetime, timedelta
from typing import Optional
from backend.core.config import settings


# ── ViewScore Calculation ─────────────────────────────────────────────────────

def calculate_view_score(views: int, likes: int, comments: int) -> tuple[float, float]:
    """
    Returns (view_score, engagement_rate).
    engagement_rate is in percent.
    """
    if views <= 0:
        return 0.0, 0.0
    engagement_rate = ((likes + comments) / views) * 100
    view_score = (views / 100) + (likes / 10) + (comments / 5) + (engagement_rate * 5)
    return round(view_score, 2), round(engagement_rate, 2)


# ── YouTube Analytics Fetch ───────────────────────────────────────────────────

def fetch_video_analytics(youtube_short_id: str) -> dict:
    """
    Fetch real-time video statistics from YouTube Data API v3.
    Returns: { views, likes, comments, engagement_rate, view_score }
    """
    from backend.services.publisher import get_youtube_client

    youtube = get_youtube_client()
    response = youtube.videos().list(
        part="statistics",
        id=youtube_short_id
    ).execute()

    items = response.get("items", [])
    if not items:
        raise ValueError(f"No YouTube video found for id: {youtube_short_id}")

    stats = items[0].get("statistics", {})
    views = int(stats.get("viewCount", 0))
    likes = int(stats.get("likeCount", 0))
    comments = int(stats.get("commentCount", 0))

    view_score, engagement_rate = calculate_view_score(views, likes, comments)

    return {
        "views": views,
        "likes": likes,
        "comments": comments,
        "engagement_rate": engagement_rate,
        "view_score": view_score,
    }


# ── DB Analytics Update ───────────────────────────────────────────────────────

def save_analytics_snapshot(clip_id: str, analytics: dict) -> None:
    """Save the latest analytics snapshot to the DB."""
    import json
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    try:
        conn.execute(
            """UPDATE clips SET
                analytics_views=?, analytics_likes=?, analytics_comments=?,
                analytics_engagement_rate=?, analytics_view_score=?,
                analytics_last_checked=?
               WHERE id=?""",
            (
                analytics["views"],
                analytics["likes"],
                analytics["comments"],
                analytics["engagement_rate"],
                analytics["view_score"],
                datetime.utcnow().isoformat(),
                clip_id,
            )
        )
        conn.commit()
        print(f"[Tracker] Saved analytics for clip {clip_id}: ViewScore={analytics['view_score']}")
    finally:
        conn.close()


# ── Scheduler Logic ───────────────────────────────────────────────────────────

def get_clips_needing_tracking() -> list[dict]:
    """
    Returns published clips that:
    - Were published within the last 3 days (72h tracking window)
    - Have fewer than 6 analytics checks (every 12h × 6 = 72h)
    - Have a youtube_short_id
    - Need optimization (optimization_attempts < 3 OR view_score not yet >= 8)
    """
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    try:
        rows = conn.execute(
            """SELECT id, youtube_short_id, analytics_check_count,
                      analytics_last_checked, optimization_attempts,
                      analytics_view_score, title, transcript_segment
               FROM clips
               WHERE publish_status='published'
                 AND youtube_short_id IS NOT NULL
                 AND analytics_check_count < 6
                 AND optimization_attempts < 3
                 AND analytics_view_score < 8.0
                 AND published_at > datetime('now', '-3 days')"""
        ).fetchall()
        return [
            {
                "id": r[0], "youtube_short_id": r[1],
                "analytics_check_count": r[2] or 0,
                "analytics_last_checked": r[3],
                "optimization_attempts": r[4] or 0,
                "analytics_view_score": r[5] or 0.0,
                "title": r[6],
                "transcript_segment": r[7],
            }
            for r in rows
        ]
    finally:
        conn.close()


def should_check_now(clip: dict, interval_hours: int = 12) -> bool:
    """Return True if it's time for the next analytics check (every 12h)."""
    last_checked = clip.get("analytics_last_checked")
    if not last_checked:
        return True
    try:
        last_dt = datetime.fromisoformat(last_checked)
        return datetime.utcnow() - last_dt >= timedelta(hours=interval_hours)
    except Exception:
        return True


def increment_check_count(clip_id: str) -> None:
    """Increment the analytics check count for a clip."""
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
    try:
        conn.execute(
            "UPDATE clips SET analytics_check_count = COALESCE(analytics_check_count, 0) + 1 WHERE id=?",
            (clip_id,)
        )
        conn.commit()
    finally:
        conn.close()
