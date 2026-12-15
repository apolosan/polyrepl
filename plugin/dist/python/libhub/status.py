"""libhub/status.py — AGENT_STATE.libhub_status cache layer.

Stores per-package probe results in AGENT_STATE.libhub_status so the warm
status() call is O(1) (RNF-426 < 5 ms).
"""

from __future__ import annotations

from typing import Any, Dict

# Per-process fallback when AGENT_STATE is not available (unit tests).
_LOCAL_CACHE: Dict[str, Dict[str, Any]] = {}


def _state_cache() -> Dict[str, Dict[str, Any]]:
    """Return the libhub_status sub-dict inside AGENT_STATE (or a local fallback)."""
    import sys
    # Priority 1: caller module's globals (jupyter kernel, python -c, etc.)
    g = sys.modules.get("__main__")
    state = getattr(g, "AGENT_STATE", None) if g is not None else None
    # Priority 2: helpers framework's AGENT_STATE (when helpers was imported)
    if not isinstance(state, dict):
        helpers_mod = sys.modules.get("helpers")
        if helpers_mod is not None:
            state = getattr(helpers_mod, "__dict__", {}).get("AGENT_STATE")                 if hasattr(helpers_mod, "__dict__") else None
    # Priority 3: local fallback (unit tests, REPL without AGENT_STATE)
    if not isinstance(state, dict):
        return _LOCAL_CACHE
    cache = state.get("libhub_status")
    if cache is None:
        cache = {}
        state["libhub_status"] = cache
    return cache


def get(name: str) -> Dict[str, Any] | None:
    """Return cached status for `name` or None if not yet probed."""
    return _state_cache().get(name)


def put(name: str, result: Dict[str, Any]) -> None:
    """Persist a probe result."""
    _state_cache()[name] = result


def clear() -> None:
    """Drop all cached entries (for tests)."""
    _state_cache().clear()
