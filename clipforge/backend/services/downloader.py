"""
Downloader Service — uses yt-dlp to download YouTube videos
"""
import asyncio
import subprocess
import json
import re
from pathlib import Path
from backend.core.config import settings


def get_yt_dlp_base_args() -> list[str]:
    """Helper to return base arguments for yt-dlp, including cookies if available."""
    args = []
    # Use client extractor args to help bypass 429/bot detection blocks
    args.extend(["--extractor-args", "youtube:player_client=ios,android"])
    
    # Check for cookies file at root or backend folder
    for path_str in ["/app/backend/cookies.txt", "/app/cookies.txt"]:
        p = Path(path_str)
        if p.exists():
            print(f"[yt-dlp] Using cookies file: {p}")
            args.extend(["--cookies", str(p)])
            break
    return args


async def get_video_info(url: str) -> dict:
    """Fetch video metadata without downloading."""
    cmd = [
        "yt-dlp",
        "--dump-json",
        "--no-playlist",
        "--quiet",
        "--js-runtimes", "node",
        "--remote-components", "ejs:github",
    ]
    cmd.extend(get_yt_dlp_base_args())
    cmd.append(url)
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"yt-dlp info failed: {stderr.decode()}")
    return json.loads(stdout.decode())


async def download_video(url: str, video_id: str, progress_callback=None) -> Path:
    """
    Download a YouTube video to a temporary workspace and return the local file path.
    Optionally calls progress_callback(percent: float) as download progresses.
    """
    import tempfile
    
    # Download to a temporary directory managed by the OS
    temp_dir = Path(tempfile.mkdtemp(prefix=f"clipforge_dl_{video_id}_"))
    output_path = temp_dir / "video.mp4"

    cmd = [
        "yt-dlp",
        "--format", "bestvideo[height<=2160][vcodec!=av01]+bestaudio/best[height<=2160][vcodec!=av01]/best",
        "--merge-output-format", "mp4",
        "--output", str(output_path),
        "--no-playlist",
        "--newline",       # one progress update per line — enables streaming parse
        "--progress",
        "--js-runtimes", "node",
        "--remote-components", "ejs:github",
    ]
    cmd.extend(get_yt_dlp_base_args())
    cmd.append(url)

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )

    # Stream stderr line-by-line to parse yt-dlp progress
    stderr_lines = []
    while True:
        line = await proc.stderr.readline()
        if not line:
            break
        text = line.decode("utf-8", errors="replace").strip()
        stderr_lines.append(text)
        print(f"[yt-dlp] {text}")   # visible in docker-compose logs

        if progress_callback and "[download]" in text:
            # yt-dlp line: "[download]  45.2% of 234.56MiB at 3.12MiB/s ETA 00:30"
            m = re.search(r"\[download\]\s+([\d.]+)%", text)
            if m:
                try:
                    progress_callback(float(m.group(1)))
                except Exception:
                    pass

    await proc.wait()
    if proc.returncode != 0:
        raise RuntimeError(f"yt-dlp download failed:\n" + "\n".join(stderr_lines[-15:]))

    if not output_path.exists():
        raise FileNotFoundError(f"Downloaded file not found: {output_path}")

    return output_path


async def get_channel_videos(channel_url: str, max_results: int = 5) -> list[dict]:
    """Get latest videos from a YouTube channel."""
    cmd = [
        "yt-dlp",
        "--dump-json",
        "--flat-playlist",
        "--playlist-end", str(max_results),
        "--quiet",
        "--js-runtimes", "node",
        "--remote-components", "ejs:github",
    ]
    cmd.extend(get_yt_dlp_base_args())
    cmd.append(channel_url)
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    stdout, stderr = await proc.communicate()

    if proc.returncode != 0:
        raise RuntimeError(f"Channel fetch failed: {stderr.decode()}")

    videos = []
    for line in stdout.decode().strip().split("\n"):
        if line.strip():
            try:
                videos.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return videos


def extract_youtube_id(url: str) -> str | None:
    """Extract YouTube video ID from URL."""
    patterns = [
        r'(?:youtube\.com/watch\?v=|youtu\.be/)([a-zA-Z0-9_-]{11})',
        r'youtube\.com/shorts/([a-zA-Z0-9_-]{11})',
    ]
    for pattern in patterns:
        match = re.search(pattern, url)
        if match:
            return match.group(1)
    return None
