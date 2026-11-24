"""
Unit tests for live YouTube stream preview resolution, caching TTL, burst streaming, and cache invalidation.
"""
import pytest
import time
from unittest.mock import AsyncMock, patch, MagicMock
from fastapi import HTTPException
from backend.api.routes.videos import (
    resolve_youtube_stream_url,
    stream_youtube_preview,
    _PREVIEW_STREAM_CACHE,
)


@pytest.fixture(autouse=True)
def clear_preview_cache():
    _PREVIEW_STREAM_CACHE.clear()
    yield
    _PREVIEW_STREAM_CACHE.clear()


@pytest.mark.asyncio
async def test_resolve_stream_url_format_and_live_hls_ttl():
    """Verify format string contains 1080p AVC1 specifier and live .m3u8 URLs get 60s TTL."""
    yt_id = "liveTest123"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    hls_url = "https://manifest.googlevideo.com/api/manifest/hls_live/index.m3u8"

    mock_proc = AsyncMock()
    mock_proc.returncode = 0
    mock_proc.communicate.return_value = (f"{hls_url}\n".encode(), b"")

    with patch("asyncio.create_subprocess_exec", return_value=mock_proc) as mock_exec:
        stream_url = await resolve_youtube_stream_url(url)
        assert stream_url == hls_url

        # Check command args passed to yt-dlp
        call_args = mock_exec.call_args[0]
        assert "-f" in call_args
        f_idx = call_args.index("-f")
        assert call_args[f_idx + 1] == "bestvideo[height<=1080][vcodec^=avc1][ext=mp4]/bestvideo[height<=1080][ext=mp4]/best[height<=1080]/best"

        # Check cache TTL: should be ~60.0s for .m3u8 URL
        assert yt_id in _PREVIEW_STREAM_CACHE
        cached_url, expire_time = _PREVIEW_STREAM_CACHE[yt_id]
        assert cached_url == hls_url
        remaining_ttl = expire_time - time.time()
        assert 50.0 < remaining_ttl <= 60.5


@pytest.mark.asyncio
async def test_resolve_stream_url_vod_ttl():
    """Verify standard VOD progressive MP4 stream URLs get 3600s TTL."""
    yt_id = "vodTest1234"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    vod_url = "https://rr3---sn.googlevideo.com/videoplayback?expire=1234&mime=video%2Fmp4"

    mock_proc = AsyncMock()
    mock_proc.returncode = 0
    mock_proc.communicate.return_value = (f"{vod_url}\n".encode(), b"")

    with patch("asyncio.create_subprocess_exec", return_value=mock_proc):
        stream_url = await resolve_youtube_stream_url(url)
        assert stream_url == vod_url

        assert yt_id in _PREVIEW_STREAM_CACHE
        cached_url, expire_time = _PREVIEW_STREAM_CACHE[yt_id]
        assert cached_url == vod_url
        remaining_ttl = expire_time - time.time()
        assert 3500.0 < remaining_ttl <= 3600.5


@pytest.mark.asyncio
async def test_resolve_stream_url_failure_invalidates_cache():
    """Verify yt-dlp failure clears cache and raises 502."""
    yt_id = "failTest123"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    _PREVIEW_STREAM_CACHE[yt_id] = ("https://old.url", time.time() - 10)  # expired cache

    mock_proc = AsyncMock()
    mock_proc.returncode = 1
    mock_proc.communicate.return_value = (b"", b"Extraction failed")

    with patch("asyncio.create_subprocess_exec", return_value=mock_proc):
        with pytest.raises(HTTPException) as exc_info:
            await resolve_youtube_stream_url(url)
        assert exc_info.value.status_code == 502
        assert yt_id not in _PREVIEW_STREAM_CACHE


@pytest.mark.asyncio
async def test_stream_youtube_preview_hls_burst_without_re():
    """Verify FFmpeg for HLS does NOT include '-re' so it can burst initial fragments immediately."""
    yt_id = "burstHls123"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    hls_url = "https://manifest.googlevideo.com/live/index.m3u8"
    _PREVIEW_STREAM_CACHE[yt_id] = (hls_url, time.time() + 60.0)

    mock_proc = AsyncMock()
    mock_proc.returncode = None
    mock_proc.stdout = AsyncMock()
    mock_proc.stdout.read = AsyncMock(side_effect=[b"frag1", b"frag2", b""])

    mock_request = MagicMock()
    mock_request.method = "GET"

    with patch("asyncio.create_subprocess_exec", return_value=mock_proc) as mock_exec:
        resp = await stream_youtube_preview(url, mock_request)
        assert resp.status_code == 200
        assert resp.media_type == "video/mp4"

        # Check FFmpeg arguments: must NOT contain "-re"
        ffmpeg_cmd = mock_exec.call_args[0]
        assert "-re" not in ffmpeg_cmd
        assert "-movflags" in ffmpeg_cmd
        assert "frag_keyframe+empty_moov+default_base_moof" in ffmpeg_cmd


@pytest.mark.asyncio
async def test_stream_youtube_preview_head_request_hls():
    """Verify HEAD request for HLS stream returns 200 with Accept-Ranges: none."""
    yt_id = "headHls1234"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    hls_url = "https://manifest.googlevideo.com/live/index.m3u8"
    _PREVIEW_STREAM_CACHE[yt_id] = (hls_url, time.time() + 60.0)

    mock_request = MagicMock()
    mock_request.method = "HEAD"

    resp = await stream_youtube_preview(url, mock_request)
    assert resp.status_code == 200
    assert resp.headers["Accept-Ranges"] == "none"
    assert resp.headers["Content-Type"] == "video/mp4"


@pytest.mark.asyncio
async def test_stream_youtube_preview_hls_process_failure_invalidates_cache():
    """Verify that when FFmpeg fails during HLS stream generation, the cache entry is invalidated."""
    yt_id = "hlsFail1234"
    url = f"https://www.youtube.com/watch?v={yt_id}"
    hls_url = "https://manifest.googlevideo.com/live/index.m3u8"
    _PREVIEW_STREAM_CACHE[yt_id] = (hls_url, time.time() + 60.0)

    # Process that immediately exits with returncode 1 (stdout.read returns b"")
    mock_proc = MagicMock()
    mock_proc.returncode = None
    mock_proc.stdout = AsyncMock()
    mock_proc.stdout.read = AsyncMock(return_value=b"")
    mock_proc.kill = MagicMock()
    async def mock_wait():
        mock_proc.returncode = 1
        return 1
    mock_proc.wait = mock_wait

    mock_request = MagicMock()
    mock_request.method = "GET"

    with patch("asyncio.create_subprocess_exec", return_value=mock_proc):
        resp = await stream_youtube_preview(url, mock_request)
        assert resp.status_code == 200

        # Consume the streaming response generator
        chunks = []
        async for chunk in resp.body_iterator:
            chunks.append(chunk)

        # Cache must be invalidated because FFmpeg failed without emitting any valid chunk
        assert yt_id not in _PREVIEW_STREAM_CACHE
