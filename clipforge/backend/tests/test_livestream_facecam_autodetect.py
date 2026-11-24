"""
test_livestream_facecam_autodetect.py
=====================================
Unit tests for the live stream facecam auto-detection endpoint:
- Verifies base64 frame decoding from client canvas snapshot.
- Verifies stream extraction fallback when frame_data is omitted.
- Verifies graceful fallback when no face is found or when stream extraction fails.
- Verifies rejection of requests missing both frame_data and youtube_url.
- Verifies complete removal of legacy YouTube thumbnail network calls (img.youtube.com).
"""

import base64
import pytest
import numpy as np
import cv2
from unittest.mock import AsyncMock, patch, MagicMock
from httpx import ASGITransport, AsyncClient

from backend.main import app


def _create_synthetic_base64_frame(width: int = 640, height: int = 360, color: tuple = (50, 50, 50)) -> str:
    """Creates a base64 encoded JPEG test frame."""
    img = np.zeros((height, width, 3), dtype=np.uint8)
    img[:] = color
    _, buf = cv2.imencode(".jpg", img)
    return base64.b64encode(buf.tobytes()).decode("utf-8")


@pytest.mark.asyncio
async def test_autodetect_with_base64_frame_success():
    """Valid base64 frame with detected corner facecam returns accurate 200 ROI structure."""
    b64_frame = _create_synthetic_base64_frame()
    mock_detection = {
        "detected": True,
        "corner": "top-right",
        "face": {"x": 0.72, "y": 0.08, "w": 0.1, "h": 0.1, "cx": 0.77, "cy": 0.13, "confidence": 0.95},
        "crop_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
    }

    with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detection):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/livestream/auto-detect-facecam",
                json={
                    "youtube_url": "https://www.youtube.com/watch?v=live12345",
                    "timestamp": 10.0,
                    "frame_data": b64_frame,
                },
            )

            assert resp.status_code == 200
            data = resp.json()
            assert data["success"] is True
            assert data["detected"] is True
            assert data["face_count"] == 1
            assert data["confidence"] == 0.95
            assert data["facecam_placement"] == "top-right"
            assert data["facecam_roi"] == {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25}
            assert data["gameplay_roi"] == {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}
            assert "top-right" in data["message"]


@pytest.mark.asyncio
async def test_autodetect_with_data_url_prefix():
    """Handles data:image/jpeg;base64, prefix sent by HTML5 canvas.toDataURL()."""
    b64_raw = _create_synthetic_base64_frame()
    data_url = f"data:image/jpeg;base64,{b64_raw}"

    mock_detection = {
        "detected": True,
        "corner": "bottom-right",
        "face": {"x": 0.75, "y": 0.65, "w": 0.1, "h": 0.1, "cx": 0.80, "cy": 0.70, "confidence": 0.92},
        "crop_roi": {"x": 0.72, "y": 0.60, "width": 0.24, "height": 0.24},
    }

    with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detection):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/livestream/auto-detect-facecam",
                json={
                    "frame_data": data_url,
                },
            )

            assert resp.status_code == 200
            data = resp.json()
            assert data["success"] is True
            assert data["detected"] is True
            assert data["facecam_placement"] == "bottom-right"
            assert data["facecam_roi"] == {"x": 0.72, "y": 0.60, "width": 0.24, "height": 0.24}


@pytest.mark.asyncio
async def test_autodetect_base64_no_face_detected():
    """When frame has no detectable face, returns graceful fallback layout."""
    b64_frame = _create_synthetic_base64_frame()

    with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=None):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/livestream/auto-detect-facecam",
                json={
                    "frame_data": b64_frame,
                },
            )

            assert resp.status_code == 200
            data = resp.json()
            assert data["success"] is True
            assert data["detected"] is False
            assert data["face_count"] == 0
            assert "No streamer facecam detected" in data["message"]
            assert data["facecam_roi"] == {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25}
            assert data["gameplay_roi"] == {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}


@pytest.mark.asyncio
async def test_autodetect_fallback_to_stream_extraction_when_frame_data_omitted():
    """When frame_data is omitted, resolves live stream URL and extracts frame via FFmpeg."""
    mock_detection = {
        "detected": True,
        "corner": "top-left",
        "face": {"x": 0.1, "y": 0.1, "w": 0.08, "h": 0.08, "cx": 0.14, "cy": 0.14, "confidence": 0.88},
        "crop_roi": {"x": 0.05, "y": 0.05, "width": 0.22, "height": 0.22},
    }

    dummy_img = np.zeros((360, 640, 3), dtype=np.uint8)

    with patch("backend.api.routes.videos.resolve_youtube_stream_url", new=AsyncMock(return_value="https://manifest.googlevideo.com/live.mp4")) as mock_resolve:
        with patch("subprocess.run") as mock_run:
            mock_run.return_value = MagicMock(returncode=0)
            with patch("os.path.exists", return_value=True), patch("os.path.getsize", return_value=5000):
                with patch("cv2.imread", return_value=dummy_img):
                    with patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detection):
                        transport = ASGITransport(app=app)
                        async with AsyncClient(transport=transport, base_url="http://test") as client:
                            resp = await client.post(
                                "/api/livestream/auto-detect-facecam",
                                json={
                                    "youtube_url": "https://www.youtube.com/watch?v=liveFallback123",
                                    "timestamp": 25.5,
                                },
                            )

                            assert resp.status_code == 200
                            mock_resolve.assert_awaited_once_with("https://www.youtube.com/watch?v=liveFallback123")
                            data = resp.json()
                            assert data["success"] is True
                            assert data["detected"] is True
                            assert data["facecam_placement"] == "top-left"
                            assert data["facecam_roi"] == {"x": 0.05, "y": 0.05, "width": 0.22, "height": 0.22}


@pytest.mark.asyncio
async def test_autodetect_missing_both_frame_and_url_raises_400():
    """Request with neither frame_data nor youtube_url returns 400 error."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/api/livestream/auto-detect-facecam",
            json={},
        )
        assert resp.status_code == 400
        assert "Either frame_data or valid youtube_url must be provided" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_autodetect_corrupt_base64_falls_back_to_stream():
    """Corrupt base64 string gracefully falls back to stream extraction without 500 error."""
    mock_detection = {
        "detected": True,
        "corner": "top-right",
        "face": {"cx": 0.8, "cy": 0.2, "confidence": 0.90},
        "crop_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
    }
    dummy_img = np.zeros((360, 640, 3), dtype=np.uint8)

    with patch("backend.api.routes.videos.resolve_youtube_stream_url", new=AsyncMock(return_value="https://googlevideo.com/stream.mp4")) as mock_resolve:
        with patch("subprocess.run", return_value=MagicMock(returncode=0)), \
             patch("os.path.exists", return_value=True), \
             patch("os.path.getsize", return_value=1024), \
             patch("cv2.imread", return_value=dummy_img), \
             patch("backend.services.facecam_detector.detect_corner_facecam", return_value=mock_detection):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await client.post(
                    "/api/livestream/auto-detect-facecam",
                    json={
                        "youtube_url": "https://www.youtube.com/watch?v=liveCorruptTest",
                        "frame_data": "invalid_base64_payload_###",
                    },
                )
                assert resp.status_code == 200
                assert mock_resolve.await_count == 1
                data = resp.json()
                assert data["success"] is True
                assert data["detected"] is True


@pytest.mark.asyncio
async def test_no_legacy_network_calls_to_img_youtube_com():
    """Verifies that img.youtube.com thumbnail downloads are completely eliminated."""
    with patch("urllib.request.urlopen") as mock_urlopen:
        mock_urlopen.side_effect = AssertionError("img.youtube.com should never be contacted!")

        b64_frame = _create_synthetic_base64_frame()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/livestream/auto-detect-facecam",
                json={
                    "youtube_url": "https://www.youtube.com/watch?v=legacyThumbnailTest",
                    "frame_data": b64_frame,
                },
            )
            assert resp.status_code == 200
            assert mock_urlopen.call_count == 0
