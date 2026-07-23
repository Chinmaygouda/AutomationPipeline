"""
YouTube Publisher Service — uploads clips to YouTube Shorts
Handles OAuth2 flow and video upload via YouTube Data API v3
"""
import json
import os
from pathlib import Path
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload
from backend.core.config import settings

SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube",
]


def get_youtube_client():
    """Build authenticated YouTube API client."""
    creds = None
    token_file = Path(settings.YOUTUBE_TOKEN_FILE)

    if token_file.exists():
        creds = Credentials.from_authorized_user_file(str(token_file), SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            if not settings.YOUTUBE_CLIENT_ID or not settings.YOUTUBE_CLIENT_SECRET:
                raise ValueError(
                    "YouTube OAuth credentials not configured. "
                    "Add YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET to .env"
                )
            # Build client secrets dict
            client_config = {
                "installed": {
                    "client_id": settings.YOUTUBE_CLIENT_ID,
                    "client_secret": settings.YOUTUBE_CLIENT_SECRET,
                    "redirect_uris": ["urn:ietf:wg:oauth:2.0:oob", "http://localhost"],
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                }
            }
            flow = InstalledAppFlow.from_client_config(client_config, SCOPES)
            creds = flow.run_local_server(port=8080)

        with open(token_file, "w") as f:
            f.write(creds.to_json())

    return build("youtube", "v3", credentials=creds)


def upload_short(
    video_path: Path,
    title: str,
    description: str = "",
    tags: list[str] = None,
    thumbnail_path: Path = None,
    privacy: str = "public",
    made_for_kids: bool = False,
    category: str = "22",
    license_type: str = "youtube",
) -> dict:
    """
    Upload a video as a YouTube Short.
    Returns: { id, url, title }
    """
    youtube = get_youtube_client()

    # YouTube Shorts: add #Shorts to title/description
    if "#Shorts" not in title and "#shorts" not in title:
        short_title = f"{title} #Shorts"
    else:
        short_title = title

    short_desc = f"{description}\n\n#Shorts #viral #trending"

    body = {
        "snippet": {
            "title": short_title[:100],
            "description": short_desc[:5000],
            "tags": (tags or []) + ["shorts", "viral", "trending"],
            "categoryId": category,
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": made_for_kids,
            "license": license_type,
        },
    }

    media = MediaFileUpload(
        str(video_path),
        mimetype="video/mp4",
        resumable=True,
        chunksize=1024 * 1024 * 5,  # 5MB chunks
    )

    request = youtube.videos().insert(
        part=",".join(body.keys()),
        body=body,
        media_body=media,
    )

    response = None
    while response is None:
        _, response = request.next_chunk()

    video_id = response["id"]

    # Set thumbnail if provided
    if thumbnail_path and thumbnail_path.exists():
        try:
            youtube.thumbnails().set(
                videoId=video_id,
                media_body=MediaFileUpload(str(thumbnail_path), mimetype="image/jpeg"),
            ).execute()
        except Exception as e:
            print(f"[Publisher] Thumbnail upload failed: {e}")

    # ── Insert tracking entry after successful upload ───────────────────────
    try:
        import sqlite3
        import uuid
        from datetime import datetime, timedelta

        extracted_clip_id = Path(video_path).parent.name
        if not extracted_clip_id or extracted_clip_id in ("uploads", "outputs", "backend", "tmp", "") or len(extracted_clip_id) < 10:
            extracted_clip_id = video_id

        conn = sqlite3.connect(str(settings.DB_PATH), timeout=30)
        now = datetime.utcnow()
        next_check = now + timedelta(hours=2)
        conn.execute(
            """INSERT INTO video_tracking_queue
                   (id, clip_id, youtube_video_id, uploaded_at, next_check_at, optimization_attempts, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                str(uuid.uuid4()),
                extracted_clip_id,
                video_id,
                now.isoformat(),
                next_check.isoformat(),
                0,
                "active"
            )
        )
        conn.commit()
        conn.close()
        print(f"[Publisher] Successfully added {extracted_clip_id} to tracking queue (next check: {next_check.isoformat()})")
    except Exception as db_err:
        print(f"[Publisher] Failed to insert tracking entry: {db_err}")

    return {
        "id": video_id,
        "url": f"https://www.youtube.com/shorts/{video_id}",
        "title": short_title,
    }



def update_video_metadata(
    youtube_video_id: str,
    title: str,
    description: str,
    tags: list[str] | None = None,
) -> dict:
    """
    Update the title, description, and tags of an already-published YouTube video.
    Used by the Phase 5 auto-optimizer.

    Returns the updated video resource snippet.
    """
    youtube = get_youtube_client()

    # Fetch current snippet (categoryId is required in the update body)
    current = youtube.videos().list(
        part="snippet",
        id=youtube_video_id,
    ).execute()
    if not current.get("items"):
        raise RuntimeError(f"Video '{youtube_video_id}' not found on YouTube.")

    snippet = current["items"][0]["snippet"]
    snippet["title"] = title[:100]
    snippet["description"] = description[:5000]
    snippet["tags"] = (tags or []) + ["shorts", "viral", "trending"]

    response = youtube.videos().update(
        part="snippet",
        body={"id": youtube_video_id, "snippet": snippet},
    ).execute()
    return response.get("snippet", {})


def get_channel_info() -> dict:
    """Get authenticated user's channel info."""
    youtube = get_youtube_client()
    response = youtube.channels().list(part="snippet,statistics", mine=True).execute()
    if response.get("items"):
        ch = response["items"][0]
        return {
            "id": ch["id"],
            "title": ch["snippet"]["title"],
            "thumbnail": ch["snippet"]["thumbnails"]["default"]["url"],
            "subscribers": ch["statistics"].get("subscriberCount", 0),
        }
    return {}


def check_auth_status() -> bool:
    """Check if YouTube OAuth is configured."""
    try:
        get_youtube_client()
        return True
    except Exception:
        return False


def get_oauth_url() -> str:
    """Generate OAuth authorization URL for first-time setup."""
    if not settings.YOUTUBE_CLIENT_ID or not settings.YOUTUBE_CLIENT_SECRET:
        return ""
    client_config = {
        "installed": {
            "client_id": settings.YOUTUBE_CLIENT_ID,
            "client_secret": settings.YOUTUBE_CLIENT_SECRET,
            "redirect_uris": ["http://localhost:8080"],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    flow = InstalledAppFlow.from_client_config(client_config, SCOPES)
    flow.redirect_uri = "http://localhost:8080"
    auth_url, _ = flow.authorization_url(prompt="consent")
    return auth_url


def exchange_code_for_token(code: str):
    """Exchange OAuth authorization code for credentials and save token."""
    client_config = {
        "installed": {
            "client_id": settings.YOUTUBE_CLIENT_ID,
            "client_secret": settings.YOUTUBE_CLIENT_SECRET,
            "redirect_uris": ["http://localhost:8080"],
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }
    flow = InstalledAppFlow.from_client_config(client_config, SCOPES)
    flow.redirect_uri = "http://localhost:8080"
    flow.fetch_token(code=code)
    creds = flow.credentials
    token_file = Path(settings.YOUTUBE_TOKEN_FILE)
    # Ensure parent directory exists
    token_file.parent.mkdir(parents=True, exist_ok=True)
    with open(token_file, "w") as f:
        f.write(creds.to_json())

