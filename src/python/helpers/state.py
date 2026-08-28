"""state helper pack (RF-87/88, M3b3, plan §3.6). Lua state contract."""
from typing import Any

_store: dict = {}

def set(key: str, value: Any) -> bool:
    _store[key] = value
    return True

def get(key: str, default: Any = None) -> Any:
    return _store.get(key, default)

def keys() -> list:
    return sorted(_store.keys())
