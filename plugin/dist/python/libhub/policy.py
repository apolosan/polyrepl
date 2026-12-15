"""libhub/policy.py — env-driven policy reader.

Defaults match docs/LIBRARY_PLAN.md §11.2:
  PYREPL_LIBHUB_ENABLED  = 1   (kill switch)
  PYREPL_LIBHUB_POLICY   = "prompt"  (one of off|prompt|auto)
  PYREPL_LIBHUB_TIMEOUT  = 120 (seconds)
  PYREPL_LIBHUB_HERMETIC = 0   (CI mode — raises instead of returning False)
"""

from typing import Any, Dict


def _env_int(name: str, default: int) -> int:
    raw = __import__("os").environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        return default


def _env_str(name: str, default: str, allowed: tuple = ()) -> str:
    raw = __import__("os").environ.get(name, default)
    if allowed and raw not in allowed:
        return default
    return raw


def policy() -> Dict[str, Any]:
    """Return the current policy as a dict. Re-read on every call (env vars change)."""
    return {
        "enabled": _env_int("PYREPL_LIBHUB_ENABLED", 1),
        "policy": _env_str("PYREPL_LIBHUB_POLICY", "prompt", ("off", "prompt", "auto")),
        "timeout": _env_int("PYREPL_LIBHUB_TIMEOUT", 120),
        "hermetic": _env_int("PYREPL_LIBHUB_HERMETIC", 0),
    }
