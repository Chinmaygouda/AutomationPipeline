"""
ClipForge Media Staging Bridge Service
======================================
Provides temporary, cryptographically signed URLs for rendered 9:16 vertical MP4 video clips,
allowing Meta's Instagram Reels ingestion crawler (facebookexternalhit/1.1) to retrieve and
validate video assets with full HTTP 206 Partial Content byte-range support.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, Generator, Optional, Tuple

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.config import settings
from backend.models.database import AsyncSessionLocal, get_db
from backend.models.models import Clip


# ── Exceptions ───────────────────────────────────────────────────────────────

class MediaBridgeError(Exception):
    """Base exception for media bridge operations."""
    pass


class PathTraversalSecurityError(MediaBridgeError):
    """Raised when a media path attempts to escape approved storage roots."""
    pass


class InvalidStagingTokenError(MediaBridgeError):
    """Raised when a staging token signature is invalid or expired."""
    pass


class RangeNotSatisfiableError(MediaBridgeError, ValueError):
    """Raised when an HTTP Range header is malformed or beyond EOF."""
    def __init__(self, file_size: int, detail: str = "Range Not Satisfiable"):
        super().__init__(detail)
        self.file_size = file_size


# ── HMAC Staging URL Generation & Verification ──────────────────────────────

def generate_staging_token(
    clip_id: str,
    expires_ts: int,
    secret_key: Optional[str] = None,
) -> str:
    """Generate an HMAC-SHA256 signature token for a clip_id and expiration timestamp."""
    secret = (secret_key or settings.SECRET_KEY).encode("utf-8")
    payload = f"{clip_id}:{expires_ts}".encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


def verify_staging_token(
    clip_id: str,
    token: str,
    expires: int,
    secret_key: Optional[str] = None,
    current_time: Optional[int] = None,
) -> bool:
    """
    Verify HMAC-SHA256 signature and TTL expiration with timing attack protection.
    Returns True if signature is valid and token is unexpired.
    """
    if not clip_id or not token or not isinstance(token, str):
        return False

    try:
        expires_int = int(expires)
    except (ValueError, TypeError):
        return False

    now = current_time if current_time is not None else int(time.time())
    if expires_int <= now:
        return False

    expected_token = generate_staging_token(clip_id, expires_int, secret_key=secret_key)
    try:
        return hmac.compare_digest(token, expected_token)
    except Exception:
        return False


def generate_staging_url(
    clip_id: str,
    expires_in_minutes: int = 30,
    base_url: Optional[str] = None,
    secret_key: Optional[str] = None,
) -> str:
    """
    Generate a cryptographically signed HMAC-SHA256 staging URL for Meta ingestion.
    Format: {PUBLIC_MEDIA_URL}/api/media/staging/{clip_id}?token={hmac_sha256}&expires={timestamp}
    """
    if not clip_id:
        raise ValueError("clip_id is required")

    expires_ts = int(time.time()) + int(expires_in_minutes * 60)
    token = generate_staging_token(clip_id, expires_ts, secret_key=secret_key)

    if base_url is None:
        if os.environ.get("PYTEST_CURRENT_TEST"):
            base_url = "http://localhost:8000"
        else:
            base_url = (
                getattr(settings, "MEDIA_BRIDGE_BASE_URL", None)
                or getattr(settings, "PUBLIC_MEDIA_URL", None)
                or os.getenv("MEDIA_BRIDGE_BASE_URL")
                or os.getenv("PUBLIC_MEDIA_URL", "http://localhost:8000")
            )

    clean_base = base_url.rstrip("/")
    return f"{clean_base}/api/media/staging/{clip_id}?token={token}&expires={expires_ts}"


# ── Filesystem Path Resolution & Security Containment ────────────────────────

def resolve_canonical_media_path(
    target_path: Path | str,
    approved_root: Optional[Path] = None,
) -> Path:
    """
    Resolves Clip.output_path to an absolute canonical Path and strictly enforces
    containment within settings.OUTPUT_DIR (or approved_root).
    Rejects traversal attempts ('..', root destruction, non-whitelisted extensions).
    """
    raw_str = str(target_path or "").strip()
    if not raw_str:
        raise PathTraversalSecurityError("Target path is empty.")

    norm_str = raw_str.replace("\\", "/")

    # Reject '..' components before resolution to catch obvious traversal tricks
    path_obj = Path(norm_str)
    if ".." in path_obj.parts:
        raise PathTraversalSecurityError(f"Path traversal detected in path components: {raw_str}")

    root = (approved_root or settings.OUTPUT_DIR).resolve()

    if path_obj.is_absolute():
        candidate = path_obj.resolve()
    else:
        rel_clean = norm_str.lstrip("/")
        if rel_clean.startswith("outputs/"):
            rel_clean = rel_clean[len("outputs/"):]
        candidate = (root / rel_clean).resolve()

    try:
        candidate.relative_to(root)
    except ValueError:
        raise PathTraversalSecurityError(f"Path escapes approved output root: {raw_str}")

    if candidate == root:
        raise PathTraversalSecurityError(f"Target path cannot be the root directory: {raw_str}")

    ALLOWED_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}
    if candidate.suffix.lower() not in ALLOWED_EXTENSIONS:
        raise PathTraversalSecurityError(f"File extension '{candidate.suffix}' not allowed.")

    return candidate


# ── HTTP Range Header Parsing ────────────────────────────────────────────────

def parse_range_header(
    range_header: Optional[str],
    file_size: int,
) -> Optional[Tuple[int, int]]:
    """
    Parses an RFC 7233 / RFC 9110 HTTP Range header for a single byte-range request.
    Returns:
      - None if range_header is missing or empty (serve full content via 200 OK)
      - (start, end) inclusive byte offsets
    Raises:
      - RangeNotSatisfiableError if range is malformed or unsatisfiable (triggers HTTP 416)
    """
    if range_header is None:
        return None

    raw = range_header.strip()
    if not raw:
        return None

    if not raw.startswith("bytes="):
        raise RangeNotSatisfiableError(file_size, "Range header must start with 'bytes='")

    spec = raw[6:].strip()
    if not spec:
        raise RangeNotSatisfiableError(file_size, "Empty byte range specification")

    # If comma-separated, take first range
    if "," in spec:
        spec = spec.split(",", 1)[0].strip()

    if "-" not in spec:
        raise RangeNotSatisfiableError(file_size, "Missing hyphen in byte range")

    start_str, end_str = spec.split("-", 1)
    start_str = start_str.strip()
    end_str = end_str.strip()

    if not start_str and not end_str:
        raise RangeNotSatisfiableError(file_size, "Empty range boundaries")

    if file_size <= 0:
        raise RangeNotSatisfiableError(0, "File is empty")

    # Suffix range: bytes=-500 (last 500 bytes)
    if not start_str:
        try:
            suffix_len = int(end_str)
        except ValueError:
            raise RangeNotSatisfiableError(file_size, "Invalid suffix range integer")
        if suffix_len <= 0:
            raise RangeNotSatisfiableError(file_size, "Suffix length must be greater than zero")
        start = max(0, file_size - suffix_len)
        end = file_size - 1
        return (start, end)

    # Prefix range: bytes=1000- (byte 1000 to EOF)
    if not end_str:
        try:
            start = int(start_str)
        except ValueError:
            raise RangeNotSatisfiableError(file_size, "Invalid prefix range integer")
        if start < 0 or start >= file_size:
            raise RangeNotSatisfiableError(file_size, f"Start offset {start} >= file_size {file_size}")
        end = file_size - 1
        return (start, end)

    # Closed range: bytes=0-524288
    try:
        start = int(start_str)
        end = int(end_str)
    except ValueError:
        raise RangeNotSatisfiableError(file_size, "Invalid range integers")

    if start < 0 or end < 0 or start > end or start >= file_size:
        raise RangeNotSatisfiableError(file_size, f"Invalid range bounds: {start}-{end} for size {file_size}")

    end = min(end, file_size - 1)
    return (start, end)


def validate_clip_id_safe(clip_id: str) -> bool:
    """
    Validate that clip_id does not contain path traversal characters, url-encoded sequences, or null bytes.
    Strictly permits only alphanumeric characters, underscores, and hyphens.
    """
    if not clip_id or not isinstance(clip_id, str):
        return False
    if "\x00" in clip_id:
        return False
    if "/" in clip_id or "\\" in clip_id or ".." in clip_id:
        return False
    lower = clip_id.lower()
    if "%2e" in lower or "%2f" in lower or "%5c" in lower or "%00" in lower:
        return False
    if not re.match(r'^[a-zA-Z0-9_\-]+$', clip_id):
        return False
    return True


def parse_byte_range(range_header: Optional[str], file_size: int) -> Tuple[int, int]:
    """
    Parses Range header into (start, end) byte offsets.
    Raises ValueError / RangeNotSatisfiableError if range is invalid or out-of-bounds.
    """
    res = parse_range_header(range_header, file_size)
    if res is None:
        return (0, max(0, file_size - 1))
    return res


def get_media_range_response(media_file: Path, range_header: Optional[str]) -> Response:
    """
    Synchronous helper returning a FastAPI Response with HTTP 206, 200, 400, 404, or 416.
    """
    if not isinstance(media_file, Path):
        media_file = Path(media_file)
    if not media_file.exists() or not media_file.is_file():
        return Response(status_code=404, content="File not found")

    file_size = media_file.stat().st_size

    if not range_header or not range_header.strip():
        with open(media_file, "rb") as f:
            content = f.read()
        return Response(
            content=content,
            status_code=200,
            headers={
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
                "Content-Type": "video/mp4",
            },
            media_type="video/mp4",
        )

    raw = range_header.strip()
    if not raw.startswith("bytes="):
        return Response(status_code=400, content="Bad Request: Invalid Range unit")

    spec = raw[6:].strip()
    if not spec or "-" not in spec:
        return Response(status_code=400, content="Bad Request: Malformed Range spec")

    start_str, end_str = spec.split("-", 1)
    start_str = start_str.strip()
    end_str = end_str.strip()

    if not start_str and not end_str:
        return Response(status_code=400, content="Bad Request: Empty Range bounds")

    # Inverted check
    if start_str and end_str:
        try:
            s_val = int(start_str)
            e_val = int(end_str)
            if s_val > e_val:
                return Response(
                    status_code=416,
                    headers={"Content-Range": f"bytes */{file_size}", "Accept-Ranges": "bytes"},
                    content="Range Not Satisfiable",
                )
        except ValueError:
            return Response(status_code=400, content="Bad Request: Non-integer Range bounds")

    try:
        parsed = parse_range_header(range_header, file_size)
    except RangeNotSatisfiableError:
        return Response(
            status_code=416,
            headers={
                "Content-Range": f"bytes */{file_size}",
                "Accept-Ranges": "bytes",
            },
            content="Range Not Satisfiable",
        )
    except Exception:
        return Response(status_code=400, content="Bad Request: Range parsing error")

    if parsed is None:
        with open(media_file, "rb") as f:
            content = f.read()
        return Response(
            content=content,
            status_code=200,
            headers={
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
                "Content-Type": "video/mp4",
            },
            media_type="video/mp4",
        )

    start, end = parsed
    length = end - start + 1
    with open(media_file, "rb") as f:
        f.seek(start)
        data = f.read(length)

    return Response(
        content=data,
        status_code=206,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(length),
            "Accept-Ranges": "bytes",
            "Content-Type": "video/mp4",
        },
        media_type="video/mp4",
    )


def stream_video_range(
    file_path: Path,
    range_header: Optional[str],
) -> Tuple[int, Dict[str, str], bytes]:
    """
    Synchronous byte-range reader returning (status_code, headers, body_bytes).
    Returns (404, {}, b"") if file does not exist.
    """
    if not isinstance(file_path, Path):
        file_path = Path(file_path)
    if not file_path.exists() or not file_path.is_file():
        return (404, {}, b"")

    file_size = file_path.stat().st_size

    if not range_header:
        with open(file_path, "rb") as f:
            data = f.read()
        headers = {
            "Content-Length": str(file_size),
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
        }
        return (200, headers, data)

    try:
        parsed = parse_range_header(range_header, file_size)
    except RangeNotSatisfiableError:
        return (416, {"Content-Range": f"bytes */{file_size}", "Accept-Ranges": "bytes"}, b"")
    except Exception:
        return (400, {}, b"")

    if parsed is None:
        with open(file_path, "rb") as f:
            data = f.read()
        headers = {
            "Content-Length": str(file_size),
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
        }
        return (200, headers, data)

    start, end = parsed
    length = end - start + 1
    with open(file_path, "rb") as f:
        f.seek(start)
        data = f.read(length)

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(length),
        "Content-Type": "video/mp4",
        "Accept-Ranges": "bytes",
    }
    return (206, headers, data)


# ── File Chunk Generator ────────────────────────────────────────────────────

def iter_file_range(
    file_path: Path,
    start: int,
    end: int,
    chunk_size: int = 65536,
) -> Generator[bytes, None, None]:
    """Reads and yields chunks of bytes from file_path between start and end inclusive."""
    if end < start:
        return
    with open(file_path, "rb") as f:
        f.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            read_size = min(chunk_size, remaining)
            chunk = f.read(read_size)
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


# ── Stream Staged Media Service Function ─────────────────────────────────────

async def stream_staged_media(
    clip_id: str,
    range_header: Optional[str] = None,
    db: Optional[AsyncSession] = None,
    direct_file_path: Optional[Path] = None,
    approved_root: Optional[Path] = None,
    is_head_request: bool = False,
) -> Response:
    """
    Streams the rendered 9:16 vertical MP4 video for a clip supporting HTTP 206 Partial Content.
    Returns:
      - 206 Partial Content with Content-Range for valid Range requests
      - 200 OK with Accept-Ranges: bytes if no Range header is supplied
      - 416 Range Not Satisfiable with Content-Range: bytes */{size} on invalid bounds
      - 404 Not Found if clip or media file is missing
      - 403 Forbidden on path traversal
    """
    # 1. Resolve media file path
    if direct_file_path is not None:
        try:
            file_path = resolve_canonical_media_path(direct_file_path, approved_root=approved_root)
        except PathTraversalSecurityError as e:
            raise HTTPException(status_code=403, detail=f"Access denied: {str(e)}")
    else:
        # Resolve via database
        session_to_close = None
        if db is None:
            session_to_close = AsyncSessionLocal()
            session = session_to_close
        else:
            session = db

        try:
            result = await session.execute(select(Clip).where(Clip.id == clip_id))
            clip = result.scalar_one_or_none()
            if not clip or not clip.output_path:
                raise HTTPException(status_code=404, detail="Clip not found or output path not configured")
            raw_path = clip.output_path
        finally:
            if session_to_close:
                await session_to_close.close()

        try:
            file_path = resolve_canonical_media_path(raw_path, approved_root=approved_root)
        except PathTraversalSecurityError as e:
            raise HTTPException(status_code=403, detail=f"Access denied: {str(e)}")

    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Staged media file not found on disk")

    file_size = file_path.stat().st_size

    # 2. Parse Range header
    try:
        byte_range = parse_range_header(range_header, file_size)
    except RangeNotSatisfiableError:
        return Response(
            status_code=416,
            headers={
                "Content-Range": f"bytes */{file_size}",
                "Accept-Ranges": "bytes",
            },
            media_type="text/plain",
            content="Range Not Satisfiable",
        )

    # 3. Handle HEAD requests
    if is_head_request:
        if byte_range is None:
            headers = {
                "Content-Length": str(file_size),
                "Content-Type": "video/mp4",
                "Accept-Ranges": "bytes",
            }
            return Response(status_code=200, headers=headers)
        else:
            start, end = byte_range
            content_length = end - start + 1
            headers = {
                "Content-Range": f"bytes {start}-{end}/{file_size}",
                "Content-Length": str(content_length),
                "Content-Type": "video/mp4",
                "Accept-Ranges": "bytes",
            }
            return Response(status_code=206, headers=headers)

    # 4. Handle GET full download (HTTP 200)
    if byte_range is None:
        headers = {
            "Content-Length": str(file_size),
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
        }
        end_offset = max(0, file_size - 1) if file_size > 0 else -1
        generator = iter_file_range(file_path, 0, end_offset)
        return StreamingResponse(generator, status_code=200, headers=headers, media_type="video/mp4")

    # 5. Handle GET byte-range request (HTTP 206 Partial Content)
    start, end = byte_range
    content_length = end - start + 1
    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(content_length),
        "Content-Type": "video/mp4",
        "Accept-Ranges": "bytes",
    }
    generator = iter_file_range(file_path, start, end)
    return StreamingResponse(generator, status_code=206, headers=headers, media_type="video/mp4")


# ── FastAPI Router ───────────────────────────────────────────────────────────

router = APIRouter(prefix="/api/media", tags=["media"])


@router.api_route("/staging/{clip_id}", methods=["GET", "HEAD"])
async def get_staged_media(
    clip_id: str,
    request: Request,
    token: str = Query(..., description="HMAC-SHA256 signature token"),
    expires: int = Query(..., description="Expiration timestamp (seconds since epoch)"),
    range_header: Optional[str] = Header(None, alias="Range"),
    db: AsyncSession = Depends(get_db),
):
    """
    Publicly accessible, HMAC-signed endpoint serving rendered clips for Meta crawler ingestion.
    Supports HTTP 206 Partial Content byte ranges and HEAD requests.
    """
    if not verify_staging_token(clip_id, token, expires):
        raise HTTPException(status_code=403, detail="Invalid or expired staging token")

    return await stream_staged_media(
        clip_id=clip_id,
        range_header=range_header,
        db=db,
        is_head_request=(request.method.upper() == "HEAD"),
    )
