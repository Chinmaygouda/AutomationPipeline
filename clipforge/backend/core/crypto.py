"""
ClipForge Cryptographic Service
===============================
Provides Fernet symmetric encryption and decryption for sensitive credentials at rest
(e.g., YouTube OAuth refresh tokens) using keys derived from settings.SECRET_KEY via PBKDF2HMAC.
"""
from __future__ import annotations

import base64
import json
import os
import tempfile
from pathlib import Path
from typing import Any

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC


TOKEN_SALT = b"clipforge_token_salt_v1"
PBKDF2_ITERATIONS = 100_000


def derive_fernet_key(secret_key: str | bytes | None = None) -> bytes:
    """
    Derives a deterministic 32-byte URL-safe base64-encoded Fernet key from the secret key
    using PBKDF2HMAC with SHA256 and static project salt.
    """
    if secret_key is None:
        try:
            from clipforge.backend.core.config import settings
        except ImportError:
            try:
                from backend.core.config import settings
            except ImportError:
                from core.config import settings
        secret_key = settings.SECRET_KEY
    if isinstance(secret_key, str):
        secret_key = secret_key.encode("utf-8")

    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=TOKEN_SALT,
        iterations=PBKDF2_ITERATIONS,
    )
    return base64.urlsafe_b64encode(kdf.derive(secret_key))


def get_fernet(secret_key: str | bytes | None = None) -> Fernet:
    """Returns a Fernet instance configured with the derived key."""
    key = derive_fernet_key(secret_key)
    return Fernet(key)


def encrypt_token(data: str | bytes, secret_key: str | bytes | None = None) -> bytes:
    """
    Encrypts arbitrary string or bytes using Fernet.
    Returns ciphertext bytes.
    """
    if isinstance(data, str):
        data = data.encode("utf-8")
    fernet = get_fernet(secret_key)
    return fernet.encrypt(data)


def decrypt_token(token_bytes: bytes | str, secret_key: str | bytes | None = None) -> str:
    """
    Decrypts Fernet ciphertext bytes (or string) and returns UTF-8 plaintext string.
    Raises cryptography.fernet.InvalidToken on corrupted, tampered, or wrong-key data.
    """
    if isinstance(token_bytes, str):
        token_bytes = token_bytes.encode("utf-8")
    fernet = get_fernet(secret_key)
    decrypted = fernet.decrypt(token_bytes)
    return decrypted.decode("utf-8")


def save_encrypted_token(
    token_path: Path,
    data: dict[str, Any] | str,
    secret_key: str | bytes | None = None,
) -> Path:
    """
    Encrypts and saves token data to disk as an .enc file using an atomic write.
    If a legacy .json file with the same stem exists, unlinks it.
    Returns the resolved .enc Path.
    """
    token_path = Path(token_path)
    if token_path.suffix != ".enc":
        enc_path = token_path.with_suffix(".enc")
        json_path = token_path.with_suffix(".json")
    else:
        enc_path = token_path
        json_path = token_path.with_suffix(".json")

    enc_path.parent.mkdir(parents=True, exist_ok=True)

    if isinstance(data, dict):
        payload = json.dumps(data, indent=2)
    else:
        payload = data

    ciphertext = encrypt_token(payload, secret_key=secret_key)

    # Atomic write pattern via temporary file
    temp_file = enc_path.with_name(f".{enc_path.name}.tmp")
    try:
        temp_file.write_bytes(ciphertext)
        temp_file.replace(enc_path)
    finally:
        if temp_file.exists():
            try:
                temp_file.unlink()
            except OSError:
                pass

    # Unlink legacy plaintext json file if present
    if json_path.exists():
        try:
            json_path.unlink()
        except OSError:
            pass

    return enc_path


def load_encrypted_token(
    token_path: Path,
    secret_key: str | bytes | None = None,
) -> dict[str, Any]:
    """
    Loads and decrypts token data from disk.
    Supports:
    1. Direct .enc files (decrypts ciphertext).
    2. Legacy .json files (reads plaintext, auto-migrates to .enc, and unlinks .json).
    Returns parsed dictionary payload.
    """
    token_path = Path(token_path)
    enc_path = token_path.with_suffix(".enc")
    json_path = token_path.with_suffix(".json")

    if enc_path.exists():
        ciphertext = enc_path.read_bytes()
        plaintext = decrypt_token(ciphertext, secret_key=secret_key)
        # Cleanup lingering plaintext file if migration had not unlinked it
        if json_path.exists():
            try:
                json_path.unlink()
            except OSError:
                pass
        return json.loads(plaintext)

    if json_path.exists():
        raw_text = json_path.read_text(encoding="utf-8")
        try:
            data = json.loads(raw_text)
        except json.JSONDecodeError:
            # File might be an .enc file erroneously given .json extension
            plaintext = decrypt_token(raw_text.encode("utf-8"), secret_key=secret_key)
            data = json.loads(plaintext)

        # Transparent Auto-Migration: encrypt to .enc and remove unencrypted .json
        save_encrypted_token(enc_path, data, secret_key=secret_key)
        try:
            json_path.unlink()
        except OSError:
            pass
        return data

    raise FileNotFoundError(f"No token file found at {enc_path} or {json_path}")
