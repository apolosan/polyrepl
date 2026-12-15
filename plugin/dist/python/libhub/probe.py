"""libhub/probe.py — fast importability probe + version detection.

Uses importlib.util.find_spec for the cheap path and only imports the module
to read __version__ when available.
"""

from __future__ import annotations

import importlib
import importlib.util
from typing import Any, Dict


def _try_import(import_name: str):
    """Attempt to import the module; return (module, error_str)."""
    try:
        mod = importlib.import_module(import_name)
        return mod, None
    except Exception as e:  # noqa: BLE001 — broad on purpose (ImportError, ModuleNotFoundError, etc.)
        return None, f"{type(e).__name__}: {e}"


def probe(import_name: str) -> Dict[str, Any]:
    """Probe whether `import_name` is importable in the current Python env.

    Returns:
        {"available": bool, "version": str | None, "error": str | None}
    """
    # Cheap path: check if the spec exists without executing import.
    spec = importlib.util.find_spec(import_name)
    if spec is None:
        return {"available": False, "version": None, "error": "ModuleNotFoundError: No module named " + repr(import_name)}
    # Spec exists — actually import to confirm and read version.
    mod, err = _try_import(import_name)
    if mod is None:
        return {"available": False, "version": None, "error": err}
    version = getattr(mod, "__version__", None)
    return {"available": True, "version": str(version) if version else None, "error": None}
