"""crypto helper pack — hashes, HMAC, entropy and UUIDs (Python stdlib only).

Canonical cross-REPL surface (src/repl/helper-catalog.ts): `crypto.sha256`,
`crypto.random_uuid`, `crypto.random_bytes`, `crypto.hmac`, `crypto.sha512`,
`crypto.base64_encode` and `crypto.base64_decode`. Mirrors the Lua
`src/lua/helpers/crypto.lua` and JS `src/js/helpers/crypto.js` packs so the
same helper names resolve in every REPL. Zero third-party dependencies.
"""
import base64 as _base64
import hashlib as _hashlib
import hmac as _hmac
import secrets as _secrets
import uuid as _uuid


def sha256(msg: str) -> str:
    """SHA-256 hex digest of a string."""
    return _hashlib.sha256(str(msg).encode("utf-8")).hexdigest()


def sha512(msg: str) -> str:
    """SHA-512 hex digest of a string."""
    return _hashlib.sha512(str(msg).encode("utf-8")).hexdigest()


def hmac(key: str, msg: str, algo: str = "sha256") -> str:
    """HMAC hex digest (default algo sha256). Matches Lua crypto.hmac(key, msg)."""
    return _hmac.new(str(key).encode("utf-8"), str(msg).encode("utf-8"), algo).hexdigest()


def random_bytes(n: int = 16) -> bytes:
    """Read n cryptographically secure random bytes (OS entropy source)."""
    n = int(n)
    if n < 1 or n > 65536:
        raise ValueError("crypto.random_bytes: n out of range (1..65536)")
    return _secrets.token_bytes(n)


def random_uuid() -> str:
    """RFC-4122 version 4 UUID from the OS entropy source."""
    return str(_uuid.uuid4())


def base64_encode(msg: str) -> str:
    """Base64 (standard alphabet) of a UTF-8 string."""
    return _base64.b64encode(str(msg).encode("utf-8")).decode("ascii")


def base64_decode(text: str) -> str:
    """Decode standard base64 back to a UTF-8 string."""
    return _base64.b64decode(str(text).encode("ascii")).decode("utf-8")
