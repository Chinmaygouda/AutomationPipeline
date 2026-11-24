"""
conftest.py
==========
Shared fixtures for backend E2E pytest suites (Tiers 1-4).
Provides isolated databases, temporary filesystem sandboxes, sample media payloads,
and resilient execution environments.
"""

import os
import sys
import json
import uuid
import tempfile
import shutil
from pathlib import Path
from typing import Generator, Dict, Any

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

# Ensure backend and clipforge root are accessible in sys.path
TEST_DIR = Path(__file__).resolve().parent
BACKEND_DIR = TEST_DIR.parent.parent
WORKSPACE_DIR = BACKEND_DIR.parent

for p in [str(WORKSPACE_DIR), str(BACKEND_DIR)]:
    if p not in sys.path:
        sys.path.insert(0, p)


@pytest.fixture(scope="session")
def project_root() -> Path:
    """Return canonical clipforge project root."""
    return WORKSPACE_DIR


@pytest.fixture(scope="session")
def backend_root() -> Path:
    """Return canonical clipforge backend root."""
    return BACKEND_DIR


@pytest.fixture
def isolated_tokens_dir(tmp_path: Path) -> Generator[Path, None, None]:
    """Provide an isolated, clean directory for YouTube OAuth tokens."""
    tokens_dir = tmp_path / "tokens"
    tokens_dir.mkdir(parents=True, exist_ok=True)
    yield tokens_dir
    if tokens_dir.exists():
        shutil.rmtree(tokens_dir, ignore_errors=True)


@pytest.fixture
def isolated_storage_dir(tmp_path: Path) -> Generator[Path, None, None]:
    """Provide an isolated temporary workspace for media uploads and processing."""
    storage_dir = tmp_path / "storage"
    uploads_dir = tmp_path / "uploads"
    outputs_dir = tmp_path / "outputs"
    for d in (storage_dir, uploads_dir, outputs_dir):
        d.mkdir(parents=True, exist_ok=True)
    yield tmp_path
    shutil.rmtree(tmp_path, ignore_errors=True)


@pytest.fixture
def sqlite_e2e_session() -> Generator[Session, None, None]:
    """
    In-memory SQLite session with foreign_keys PRAGMA enabled.
    Creates all ORM tables declared in backend.models.models.Base.
    """
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False}
    )

    @event.listens_for(engine, "connect")
    def set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    try:
        from backend.models.models import Base
        Base.metadata.create_all(engine)
    except Exception as e:
        pytest.fail(f"Failed to create ORM tables for test session: {e}")

    with Session(engine) as session:
        yield session

    engine.dispose()


@pytest.fixture
def sample_media_headers() -> Dict[str, bytes]:
    """
    Authoritative binary headers for container magic-byte verification.
    """
    return {
        # MP4 / ISOBMFF: 4 bytes length, 'ftyp', 4 bytes major brand
        "isobmff_mp4": b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom",
        "isobmff_isom": b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00isomiso2mp41",
        "isobmff_quicktime": b"\x00\x00\x00\x14ftypqt  \x20\x05\x03\x00qt  ",
        # WebM / Matroska EBML ID: 0x1A 0x45 0xDF 0xA3
        "webm_ebml": b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\xf2\x81\x04\x42\x82\x84webm",
        "mkv_ebml": b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\xf2\x81\x04\x42\x82\x88matroska",
        # AVI: 'RIFF' + 4 bytes size + 'AVI '
        "avi_riff": b"RIFF\x78\x56\x34\x12AVI LIST\x00\x00\x00\x00hdrl",
        # Non-media / Executable / Attack payloads
        "windows_pe_exe": b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff\x00\x00",
        "linux_elf": b"\x7fELF\x02\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00",
        "plain_text": b"This is not a video container file. Malicious payload here.",
        "short_payload": b"\x00\x00\x00\x08ftyp",  # Less than 12 bytes
    }


@pytest.fixture
def sample_oauth_token() -> Dict[str, Any]:
    """Standard YouTube OAuth token dictionary."""
    return {
        "token": "ya29.a0AfH6SMB_SAMPLE_ACCESS_TOKEN_ABC123",
        "refresh_token": "1//04_SAMPLE_REFRESH_TOKEN_XYZ789",
        "token_uri": "https://oauth2.googleapis.com/token",
        "client_id": "123456789-sampleclientid.apps.googleusercontent.com",
        "client_secret": "GOCSPX-SampleClientSecret123",
        "scopes": [
            "https://www.googleapis.com/auth/youtube.upload",
            "https://www.googleapis.com/auth/youtube"
        ],
        "expiry": "2026-12-31T23:59:59Z"
    }


@pytest.fixture
def clean_env():
    """Context manager to preserve os.environ state across tests."""
    old_env = os.environ.copy()
    yield os.environ
    os.environ.clear()
    os.environ.update(old_env)
