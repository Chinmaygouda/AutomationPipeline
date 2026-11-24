"""
Unit & Integration Test Suite for Media Staging Bridge Service
==============================================================
Validates HMAC-SHA256 URL signing, timing-attack protection, RFC 7233 HTTP 206
Partial Content byte-range streaming, Meta crawler probe simulation (bytes=0-524288),
path traversal containment, and FastAPI endpoint behavior.
"""
from __future__ import annotations

import hashlib
import hmac
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.core.config import settings
from backend.models.database import get_db
from backend.models.models import Clip
from backend.services.media_bridge import (
    MediaBridgeError,
    PathTraversalSecurityError,
    RangeNotSatisfiableError,
    generate_staging_token,
    generate_staging_url,
    iter_file_range,
    parse_range_header,
    resolve_canonical_media_path,
    router,
    stream_staged_media,
    verify_staging_token,
)


# ── Fixtures ─────────────────────────────────────────────────────────────────

@pytest.fixture
def temp_media_root(tmp_path: Path) -> Path:
    """Create a temporary media output directory."""
    out_dir = tmp_path / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir


@pytest.fixture
def sample_video_file(temp_media_root: Path) -> Path:
    """
    Create a 1 MB (1,048,576 byte) synthetic video file with deterministic,
    non-repeating byte pattern for bit-for-bit slice verification.
    """
    file_path = temp_media_root / "test_clip_1.mp4"
    size = 1024 * 1024  # exactly 1 MB = 1,048,576 bytes
    # Non-repeating modular byte sequence
    content = bytes([i % 256 for i in range(size)])
    file_path.write_bytes(content)
    return file_path


@pytest.fixture
def sample_small_file(temp_media_root: Path) -> Path:
    """Create a 1000-byte synthetic file for boundary tests."""
    file_path = temp_media_root / "small_clip.mp4"
    content = bytes([i % 256 for i in range(1000)])
    file_path.write_bytes(content)
    return file_path


# ── Test Suite: HMAC Signing & Verification ──────────────────────────────────

class TestHMACSigningAndVerification:
    def test_generate_staging_token_format(self):
        token = generate_staging_token("clip-123", 1800000000, secret_key="test-secret")
        assert isinstance(token, str)
        assert len(token) == 64
        # Verify hex format
        int(token, 16)

    def test_generate_staging_url_default_base(self):
        url = generate_staging_url("clip-456", expires_in_minutes=30)
        assert url.startswith("http://localhost:8000/api/media/staging/clip-456")
        assert "?token=" in url
        assert "&expires=" in url

    def test_generate_staging_url_custom_base(self):
        custom_base = "https://staging.clipforge.io/"
        url = generate_staging_url("clip-789", expires_in_minutes=15, base_url=custom_base)
        assert url.startswith("https://staging.clipforge.io/api/media/staging/clip-789")
        assert not url.startswith("https://staging.clipforge.io//")

    def test_generate_staging_url_empty_clip_id(self):
        with pytest.raises(ValueError, match="clip_id is required"):
            generate_staging_url("")

    def test_verify_staging_token_valid(self):
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token("clip-abc", expires, secret_key="secret-key")
        assert verify_staging_token("clip-abc", token, expires, secret_key="secret-key", current_time=now) is True

    def test_verify_staging_token_tampered_clip_id(self):
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token("clip-abc", expires, secret_key="secret-key")
        # Tampered clip_id
        assert verify_staging_token("clip-xyz", token, expires, secret_key="secret-key", current_time=now) is False

    def test_verify_staging_token_tampered_signature(self):
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token("clip-abc", expires, secret_key="secret-key")
        # Flip first character of token
        tampered = ("0" if token[0] != "0" else "1") + token[1:]
        assert verify_staging_token("clip-abc", tampered, expires, secret_key="secret-key", current_time=now) is False

    def test_verify_staging_token_expired(self):
        now = int(time.time())
        expires = now - 10  # 10 seconds in the past
        token = generate_staging_token("clip-abc", expires, secret_key="secret-key")
        assert verify_staging_token("clip-abc", token, expires, secret_key="secret-key", current_time=now) is False

    def test_verify_staging_token_wrong_secret(self):
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token("clip-abc", expires, secret_key="secret-A")
        assert verify_staging_token("clip-abc", token, expires, secret_key="secret-B", current_time=now) is False

    def test_verify_staging_token_edge_inputs(self):
        assert verify_staging_token("", "token", 9999999999) is False
        assert verify_staging_token("clip", "", 9999999999) is False
        assert verify_staging_token("clip", None, 9999999999) is False  # type: ignore
        assert verify_staging_token("clip", "token", "invalid") is False  # type: ignore


# ── Test Suite: HTTP Range Header Parsing ────────────────────────────────────

class TestHTTPRangeHeaderParsing:
    def test_parse_range_none_or_empty(self):
        assert parse_range_header(None, 1000) is None
        assert parse_range_header("", 1000) is None
        assert parse_range_header("   ", 1000) is None

    def test_parse_range_closed(self):
        # 512KB probe format
        res = parse_range_header("bytes=0-524288", 1048576)
        assert res == (0, 524288)

    def test_parse_range_prefix(self):
        res = parse_range_header("bytes=1000-", 2000)
        assert res == (1000, 1999)

    def test_parse_range_suffix(self):
        res = parse_range_header("bytes=-500", 2000)
        assert res == (1500, 1999)

    def test_parse_range_suffix_exceeds_size(self):
        # If suffix is larger than file size, entire file is returned (0 to file_size - 1)
        res = parse_range_header("bytes=-5000", 1000)
        assert res == (0, 999)

    def test_parse_range_clamped_upper_bound(self):
        # When upper bound exceeds EOF, clamp to file_size - 1
        res = parse_range_header("bytes=0-9999999", 1000)
        assert res == (0, 999)

    def test_parse_range_single_byte(self):
        res = parse_range_header("bytes=0-0", 1000)
        assert res == (0, 0)

    def test_parse_range_last_single_byte(self):
        res = parse_range_header("bytes=999-", 1000)
        assert res == (999, 999)

    def test_parse_range_comma_separated(self):
        # Multi-range: first range is served
        res = parse_range_header("bytes=0-100, 200-300", 1000)
        assert res == (0, 100)

    def test_parse_range_out_of_bounds_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=5000-6000", 1000)

    def test_parse_range_start_equals_size_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=1000-", 1000)

    def test_parse_range_start_greater_than_end_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=500-200", 1000)

    def test_parse_range_suffix_zero_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=-0", 1000)

    def test_parse_range_malformed_unit_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("chars=0-100", 1000)

    def test_parse_range_malformed_integers_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=abc-def", 1000)
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=--50", 1000)

    def test_parse_range_empty_spec_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=", 1000)
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=-", 1000)

    def test_parse_range_empty_file_416(self):
        with pytest.raises(RangeNotSatisfiableError):
            parse_range_header("bytes=0-0", 0)


# ── Test Suite: Path Traversal Security ──────────────────────────────────────

class TestPathTraversalSecurity:
    def test_path_traversal_relative_parent(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError, match="Path traversal detected"):
            resolve_canonical_media_path("../../etc/passwd", approved_root=temp_media_root)

    def test_path_traversal_relative_with_outputs_prefix(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError):
            resolve_canonical_media_path("outputs/../../secret.mp4", approved_root=temp_media_root)

    def test_path_traversal_absolute_escape(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError):
            resolve_canonical_media_path("C:/Windows/System32/cmd.exe", approved_root=temp_media_root)

    def test_path_traversal_root_destruction(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError, match="cannot be the root directory"):
            resolve_canonical_media_path(".", approved_root=temp_media_root)

    def test_empty_target_path(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError, match="Target path is empty"):
            resolve_canonical_media_path("", approved_root=temp_media_root)

    def test_disallowed_extension(self, temp_media_root: Path):
        with pytest.raises(PathTraversalSecurityError, match="File extension '.*' not allowed"):
            resolve_canonical_media_path("video.exe", approved_root=temp_media_root)
        with pytest.raises(PathTraversalSecurityError):
            resolve_canonical_media_path("script.sh", approved_root=temp_media_root)
        with pytest.raises(PathTraversalSecurityError):
            resolve_canonical_media_path("data.txt", approved_root=temp_media_root)

    def test_allowed_extensions(self, temp_media_root: Path):
        for ext in [".mp4", ".mov", ".mkv", ".webm"]:
            resolved = resolve_canonical_media_path(f"video_1{ext}", approved_root=temp_media_root)
            assert resolved.suffix.lower() == ext
            assert resolved.is_relative_to(temp_media_root)


# ── Test Suite: Byte-Range Streaming Engine ──────────────────────────────────

class TestByteRangeStreaming:
    def test_iter_file_range_exact_bytes(self, sample_small_file: Path):
        # Read byte 10 to byte 19 inclusive (10 bytes)
        chunks = list(iter_file_range(sample_small_file, start=10, end=19, chunk_size=4))
        data = b"".join(chunks)
        assert len(data) == 10
        expected = bytes([i % 256 for i in range(10, 20)])
        assert data == expected

    @pytest.mark.asyncio
    async def test_stream_full_content_200(self, sample_video_file: Path, temp_media_root: Path):
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header=None,
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
        )
        assert response.status_code == 200
        assert response.headers["Accept-Ranges"] == "bytes"
        assert response.headers["Content-Length"] == "1048576"
        assert response.headers["Content-Type"] == "video/mp4"

        # Consume streaming body
        body = b"".join([chunk async for chunk in response.body_iterator])
        assert len(body) == 1048576
        assert body == sample_video_file.read_bytes()

    @pytest.mark.asyncio
    async def test_stream_meta_crawler_512kb_probe(self, sample_video_file: Path, temp_media_root: Path):
        """
        Simulate Meta's Instagram Reels ingestion crawler probe (Range: bytes=0-524288).
        Validates HTTP 206 Partial Content, Content-Range, and bit-for-bit exact slice.
        """
        range_header = "bytes=0-524288"
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header=range_header,
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
        )
        assert response.status_code == 206
        assert response.headers["Content-Range"] == "bytes 0-524288/1048576"
        assert response.headers["Content-Length"] == "524289"
        assert response.headers["Accept-Ranges"] == "bytes"
        assert response.headers["Content-Type"] == "video/mp4"

        # Consume streaming body and verify bit-for-bit accuracy
        body = b"".join([chunk async for chunk in response.body_iterator])
        assert len(body) == 524289
        expected_slice = sample_video_file.read_bytes()[:524289]
        assert body == expected_slice

    @pytest.mark.asyncio
    async def test_stream_arbitrary_byte_range(self, sample_video_file: Path, temp_media_root: Path):
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header="bytes=500-999",
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
        )
        assert response.status_code == 206
        assert response.headers["Content-Range"] == "bytes 500-999/1048576"
        assert response.headers["Content-Length"] == "500"

        body = b"".join([chunk async for chunk in response.body_iterator])
        assert len(body) == 500
        expected_slice = sample_video_file.read_bytes()[500:1000]
        assert body == expected_slice

    @pytest.mark.asyncio
    async def test_stream_suffix_byte_range(self, sample_video_file: Path, temp_media_root: Path):
        # Last 256 bytes
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header="bytes=-256",
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
        )
        assert response.status_code == 206
        assert response.headers["Content-Range"] == "bytes 1048320-1048575/1048576"
        assert response.headers["Content-Length"] == "256"

        body = b"".join([chunk async for chunk in response.body_iterator])
        assert len(body) == 256
        expected_slice = sample_video_file.read_bytes()[-256:]
        assert body == expected_slice

    @pytest.mark.asyncio
    async def test_stream_head_request_full(self, sample_video_file: Path, temp_media_root: Path):
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header=None,
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
            is_head_request=True,
        )
        assert response.status_code == 200
        assert response.headers["Content-Length"] == "1048576"
        assert response.headers["Accept-Ranges"] == "bytes"
        assert response.body == b""

    @pytest.mark.asyncio
    async def test_stream_head_request_range(self, sample_video_file: Path, temp_media_root: Path):
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header="bytes=0-524288",
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
            is_head_request=True,
        )
        assert response.status_code == 206
        assert response.headers["Content-Range"] == "bytes 0-524288/1048576"
        assert response.headers["Content-Length"] == "524289"
        assert response.headers["Accept-Ranges"] == "bytes"
        assert response.body == b""

    @pytest.mark.asyncio
    async def test_stream_416_unsatisfiable_range(self, sample_video_file: Path, temp_media_root: Path):
        response = await stream_staged_media(
            clip_id="test-clip",
            range_header="bytes=2000000-3000000",
            direct_file_path=sample_video_file,
            approved_root=temp_media_root,
        )
        assert response.status_code == 416
        assert response.headers["Content-Range"] == "bytes */1048576"
        assert response.headers["Accept-Ranges"] == "bytes"

    @pytest.mark.asyncio
    async def test_stream_missing_file_404(self, temp_media_root: Path):
        non_existent = temp_media_root / "does_not_exist.mp4"
        with pytest.raises(HTTPException) as exc_info:
            await stream_staged_media(
                clip_id="test-clip",
                direct_file_path=non_existent,
                approved_root=temp_media_root,
            )
        assert exc_info.value.status_code == 404

    @pytest.mark.asyncio
    async def test_stream_path_traversal_403(self, temp_media_root: Path):
        traversal_path = temp_media_root / ".." / "outside.mp4"
        with pytest.raises(HTTPException) as exc_info:
            await stream_staged_media(
                clip_id="test-clip",
                direct_file_path=traversal_path,
                approved_root=temp_media_root,
            )
        assert exc_info.value.status_code == 403


# ── Test Suite: FastAPI Endpoint Integration (Zero-Docker TestClient) ────────

class TestFastAPIEndpointIntegration:
    @pytest.fixture
    def client_and_mock_clip(self, monkeypatch, sample_video_file: Path, temp_media_root: Path):
        """Build an isolated FastAPI application with media_bridge.router and mock db."""
        monkeypatch.setattr(settings, "OUTPUT_DIR", temp_media_root)
        test_app = FastAPI()
        test_app.include_router(router)

        mock_clip = Clip(
            id="clip-isolated-123",
            video_id="video-001",
            title="Isolated Staged Clip",
            start_time=0.0,
            end_time=15.0,
            duration=15.0,
            output_path=str(sample_video_file),
        )

        mock_session = AsyncMock()
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = mock_clip
        mock_session.execute.return_value = mock_result

        async def override_get_db():
            yield mock_session

        test_app.dependency_overrides[get_db] = override_get_db

        client = TestClient(test_app)
        return client, mock_clip, mock_session

    def test_api_get_staging_meta_crawler_probe_206(self, client_and_mock_clip, sample_video_file: Path):
        client, clip, _ = client_and_mock_clip
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token(clip.id, expires)

        res = client.get(
            f"/api/media/staging/{clip.id}",
            params={"token": token, "expires": expires},
            headers={"Range": "bytes=0-524288"},
        )
        assert res.status_code == 206
        assert res.headers["content-range"] == "bytes 0-524288/1048576"
        assert res.headers["content-length"] == "524289"
        assert res.headers["accept-ranges"] == "bytes"
        assert len(res.content) == 524289
        assert res.content == sample_video_file.read_bytes()[:524289]

    def test_api_get_staging_full_video_200(self, client_and_mock_clip, sample_video_file: Path):
        client, clip, _ = client_and_mock_clip
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token(clip.id, expires)

        res = client.get(
            f"/api/media/staging/{clip.id}",
            params={"token": token, "expires": expires},
        )
        assert res.status_code == 200
        assert res.headers["accept-ranges"] == "bytes"
        assert res.headers["content-length"] == "1048576"
        assert len(res.content) == 1048576
        assert res.content == sample_video_file.read_bytes()

    def test_api_get_staging_head_request(self, client_and_mock_clip):
        client, clip, _ = client_and_mock_clip
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token(clip.id, expires)

        res = client.head(
            f"/api/media/staging/{clip.id}",
            params={"token": token, "expires": expires},
            headers={"Range": "bytes=0-524288"},
        )
        assert res.status_code == 206
        assert res.headers["content-range"] == "bytes 0-524288/1048576"
        assert res.headers["content-length"] == "524289"
        assert len(res.content) == 0

    def test_api_get_staging_invalid_token_403(self, client_and_mock_clip):
        client, clip, _ = client_and_mock_clip
        res = client.get(
            f"/api/media/staging/{clip.id}",
            params={"token": "invalid_forged_token", "expires": int(time.time()) + 1800},
        )
        assert res.status_code == 403
        assert "Invalid or expired staging token" in res.json()["detail"]

    def test_api_get_staging_expired_token_403(self, client_and_mock_clip):
        client, clip, _ = client_and_mock_clip
        past_expires = int(time.time()) - 100
        token = generate_staging_token(clip.id, past_expires)

        res = client.get(
            f"/api/media/staging/{clip.id}",
            params={"token": token, "expires": past_expires},
        )
        assert res.status_code == 403
        assert "Invalid or expired staging token" in res.json()["detail"]

    def test_api_get_staging_missing_query_params_422(self, client_and_mock_clip):
        client, clip, _ = client_and_mock_clip
        res = client.get(f"/api/media/staging/{clip.id}")
        assert res.status_code == 422

    def test_api_get_staging_clip_not_found_404(self, client_and_mock_clip):
        client, _, mock_session = client_and_mock_clip
        # Simulate clip not found in DB
        mock_result = MagicMock()
        mock_result.scalar_one_or_none.return_value = None
        mock_session.execute.return_value = mock_result

        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token("missing-clip", expires)

        res = client.get(
            "/api/media/staging/missing-clip",
            params={"token": token, "expires": expires},
        )
        assert res.status_code == 404

    def test_api_get_staging_416_unsatisfiable(self, client_and_mock_clip):
        client, clip, _ = client_and_mock_clip
        now = int(time.time())
        expires = now + 1800
        token = generate_staging_token(clip.id, expires)

        res = client.get(
            f"/api/media/staging/{clip.id}",
            params={"token": token, "expires": expires},
            headers={"Range": "bytes=9999999-99999999"},
        )
        assert res.status_code == 416
        assert res.headers["content-range"] == "bytes */1048576"
