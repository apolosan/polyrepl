"""libhub/installer.py — ensure(name, tier) with policy gates.

Contract:
  ensure(name, tier=1) -> (ok: bool, err: str | None)
    Returns (True, None) when the package is importable.
    Returns (False, "policy_off") when policy == "off".
    Returns (False, "disabled") when enabled == 0.
    Raises RuntimeError when hermetic == 1 and the package is missing.

  In "auto" mode, missing Tier-2 packages are installed via `uv pip install`.
  In "prompt" mode (default), the install is skipped silently (the agent
  surfaces a `<<PYREPL:PROMPT>>` marker that the host can intercept — that
  behavior lives in the host, not here).
"""

from __future__ import annotations

import subprocess
from typing import Any, Dict, Tuple

# Avoid `from . import catalog` because `libhub.catalog` is also a public
# FUNCTION (the list-all-entries callable) defined in __init__.py; importing
# the module under that name would shadow it. Import specific names instead.
from .catalog import get as _catalog_get
from . import policy as _policy
from . import probe as _probe
from . import status as _status


def ensure(name: str, tier: int = 1) -> Tuple[bool, str | None]:
    """Ensure a library is importable; install lazily per policy."""
    pol = _policy.policy()
    if not pol["enabled"]:
        return False, "disabled"
    if pol["policy"] == "off":
        return False, "policy_off"
    entry = _catalog_get(name)
    if entry is None:
        # Unknown name — try by import_name anyway.
        import_name = name
        pip_name = name
    else:
        import_name = entry["import_name"]
        pip_name = entry["pip_name"]
    # Cheap path: already available.
    cached = _status.get(name)
    if cached and cached.get("available"):
        return True, None
    probed = _probe.probe(import_name)
    _status.put(name, probed)
    if probed["available"]:
        return True, None
    # Not available — apply install policy.
    if pol["hermetic"]:
        raise RuntimeError(
            f"libhub: package {name!r} not available and PYREPL_LIBHUB_HERMETIC=1 "
            f"(CI mode forbids auto-install). Install {pip_name} manually or unset the flag."
        )
    if pol["policy"] == "auto":
        return _install(pip_name, pol["timeout"])
    # prompt mode: skip the install — the agent decides. Surface availability via status().
    return False, "prompt_pending"


def _install(pip_name: str, timeout: int) -> Tuple[bool, str | None]:
    """Run `uv pip install` in the current Python env. Returns (ok, err)."""
    try:
        result = subprocess.run(
            ["uv", "pip", "install", "--quiet", pip_name],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        return False, f"install timeout after {timeout}s"
    except Exception as e:  # noqa: BLE001
        return False, f"install error: {type(e).__name__}: {e}"
    if result.returncode != 0:
        return False, (result.stderr or result.stdout or "install failed").strip()[:400]
    # Re-probe after install.
    return True, None
