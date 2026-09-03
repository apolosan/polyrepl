"""libhub — Python Library Hub for the polyrepl extension.

Public API:
  catalog()     -> List[Dict]   (every Tier-1 + Tier-2 entry)
  get(name)     -> Dict | None  (single catalog entry by name)
  list_tier(n)  -> List[Dict]   (entries for tier n)
  policy()      -> Dict         (current env-driven policy)
  ensure(name, tier=1) -> (bool, err_str | None)
  status(name)  -> Dict         (cached probe result; lazily probes on first call)
  list()        -> List[str]    (canonical names of all catalog entries)
"""

from .catalog import catalog, get, list_tier
from .installer import ensure
from .policy import policy
from .probe import probe as _probe_impl
from .status import clear as _clear_status, get as _status_get, put as _status_put


def list() -> list:
    """Canonical names of every catalog entry (Tier 1 + Tier 2)."""
    return sorted(e["name"] for e in catalog())


def status(name: str) -> dict:
    """Return the cached probe result for `name`, lazily probing on first call."""
    cached = _status_get(name)
    if cached is not None:
        return cached
    result = _probe_impl(name)
    _status_put(name, result)
    return result




def describe(name: str) -> dict:
    """Return a structured description of a catalog entry.

    Returns a dict like:
        {
            "name": "shell",
            "tier": 1,
            "pip_name": "plumbum",
            "import_name": "plumbum",
            "pack": "shell",
            "helpers": ["cmd", "run", "run_batch", "sh_command", "sh_ls", "sh_git"],
            "callable": True,   # False if the pack is not loaded
        }
    Returns None if name is not found.
    """
    entry = _catalog.get(name)
    if entry is None:
        return None
    mod = _status._state_cache().__class__.__name__ and None  # placeholder
    from . import _PACKS as _packs_mod
    mod = _packs_mod.__dict__.get("_PACKS", {}).get(entry["pack"])
    return {
        **entry,
        "callable": mod is not None and all(
            hasattr(mod, fn) for fn in entry.get("helpers", [])
        ),
    }


__all__ = [
    "catalog",
    "describe",   # added in Step 5
    "ensure",
    "get",
    "list",
    "list_tier",
    "policy",
    "status",
]


__all__ = [
    "catalog",
    "ensure",
    "get",
    "list",
    "list_tier",
    "policy",
    "status",
]
