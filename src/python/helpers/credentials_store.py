"""src/python/helpers/credentials_store.py — secure storage for TYPESAFE_API_KEY.

Public API (façade):
  - set_key(value)         : persist to disk; refuses if value is empty / whitespace / wrong prefix
  - get_key()              : returns env value if set (env > file); else file value; else None
  - has_key()              : True if file exists with valid content (env NOT consulted)
  - clear()                : idempotent file removal
  - load_into_env()        : os.environ.setdefault('TYPESAFE_API_KEY', file_value) — never overwrites

Design patterns (D6):
  - Memento   : persist state to disk and restore on next session
  - Adapter   : wrap low-level file I/O for the policy layer
  - Façade    : single module exposes the 5 functions above

Security posture:
  - File mode is forced to 0o600 after every write
  - Reading refuses if file mode has any group/other bit set (fail-closed)
  - Logging never includes the key value (only metadata)
  - JSON corruption → None + WARNING log, never raises

References:
  - Plan:  docs/TYPESAFE_USE_CASES_DEV_PLAN.md §6 Passo 0.0c (A12)
  - Audit: docs/TYPESAFE_USE_CASES_AUDIT_V1.md (F-A01, F-F02, F-G02 partial)
"""
from __future__ import annotations

import json
import logging
import os
import stat
import tempfile
from pathlib import Path
from typing import Optional

LOG = logging.getLogger("helpers.credentials_store")

# Env var name — single source of truth for the constant.
_ENV_KEY = "TYPESAFE_API_KEY"

# File path: $HOME/.config/polyrepl/credentials.json
_FILE_NAME = "credentials.json"
_DIR_PARTS = (".config", "polyrepl")

# Mode bits
_FILE_MODE = 0o600  # owner RW only
_LEAKY_MODE_MASK = 0o077  # any of group/other bits ⇒ refuse


def _cred_path() -> Path:
    """Resolve the credential file path under the current HOME (override-aware)."""
    home = Path(os.environ.get("HOME") or Path.home())
    return home.joinpath(*_DIR_PARTS, _FILE_NAME)


def _ensure_parent(path: Path) -> None:
    """mkdir -p the parent directory (Jev: C1, noul=0.61 → CRITICAL)."""
    path.parent.mkdir(parents=True, exist_ok=True)


def set_key(value: str) -> None:
    """Persist the API key to disk with 0o600 perms. Atomic write via temp+rename.

    Args:
        value: the full TYPESAFE_API_KEY string (e.g. "apik_xxxx...").

    Raises:
        ValueError: if value is empty, has surrounding whitespace, or
            does not start with the expected "apik_" prefix.
        OSError: if the filesystem refuses to create or write the file.
    """
    if not isinstance(value, str):
        raise TypeError(f"value must be str, got {type(value).__name__}")
    if not value:
        raise ValueError("value must be non-empty")
    if value != value.strip():
        raise ValueError("value must not have surrounding whitespace")
    if not value.startswith("apik_"):
        raise ValueError("value must start with 'apik_' prefix")

    path = _cred_path()
    _ensure_parent(path)

    # Atomic write: temp file in same dir + rename (no half-written file).
    payload = json.dumps({_ENV_KEY: value}, ensure_ascii=False)
    fd, tmp_path_str = tempfile.mkstemp(
        prefix=".credentials.", suffix=".json.tmp", dir=str(path.parent)
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.chmod(tmp_path_str, _FILE_MODE)
        os.replace(tmp_path_str, path)
    except Exception:
        # Clean up the temp file on any failure.
        try:
            os.unlink(tmp_path_str)
        except OSError:
            pass
        raise

    # Defensive: re-assert mode (in case os.replace preserved different perms).
    try:
        os.chmod(path, _FILE_MODE)
    except OSError:
        pass


def _read_file(path: Path) -> Optional[str]:
    """Read + parse the credential file; enforce permission policy.

    Raises PermissionError if mode has any group/other bit set (fail-closed).
    Returns None if file missing or JSON invalid (with WARNING log).
    """
    try:
        st = path.stat()
    except FileNotFoundError:
        return None

    mode = stat.S_IMODE(st.st_mode)
    if mode & _LEAKY_MODE_MASK:
        # Refuse to read a leaky file (security fail-closed).
        raise PermissionError(
            f"credential file {path} has mode {oct(mode)}; refusing to read "
            f"(expected 0o600 to protect the API key from group/other access)"
        )

    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as e:
        LOG.warning("read failed: %s", e)
        return None

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        LOG.warning("credential file has invalid json: %s", e)
        return None

    if not isinstance(data, dict):
        LOG.warning("credential file root is not a dict")
        return None

    value = data.get(_ENV_KEY)
    if not isinstance(value, str):
        LOG.warning("credential file key is not a string")
        return None
    return value


def get_key() -> Optional[str]:
    """Return the API key. Precedence: env var > file > None.

    Env var is consulted FIRST so the launcher / operator override wins.
    """
    env = os.environ.get(_ENV_KEY)
    if env:
        return env
    return _read_file(_cred_path())


def has_key() -> bool:
    """True iff a valid credential file exists on disk (env var NOT consulted)."""
    value = _read_file(_cred_path())
    return value is not None


def clear() -> None:
    """Remove the credential file (idempotent — silent if absent)."""
    path = _cred_path()
    try:
        path.unlink()
    except FileNotFoundError:
        pass


def load_into_env() -> None:
    """Set TYPESAFE_API_KEY in os.environ from the file IF not already set.

    Uses os.environ.setdefault so an explicit env var (launcher, CI, manual
    export) always wins. Call this once at PYREPL kernel boot from
    helpers/state.py.
    """
    env = os.environ.get(_ENV_KEY)
    if env:
        return
    value = _read_file(_cred_path())
    if value:
        os.environ[_ENV_KEY] = value
