"""pyrepl helper framework registry (M3b3, plan §3.6)."""
from typing import Callable, Dict, List

_REGISTRY: Dict[str, Dict[str, Callable]] = {}

def register(pack: str, name: str, fn: Callable) -> None:
    _REGISTRY.setdefault(pack, {})[name] = fn

def _call(pack: str, name: str, *args, **kwargs):
    fn = _REGISTRY.get(pack, {}).get(name)
    if fn is None:
        raise KeyError(f"helper {pack}.{name} not registered")
    return fn(*args, **kwargs)

def catalog() -> str:
    lines = ["# pyrepl helper catalog"]
    for pack in sorted(_REGISTRY):
        lines.append(f"\n## {pack}")
        for name in sorted(_REGISTRY[pack]):
            fn = _REGISTRY[pack][name]
            doc = (fn.__doc__ or "").strip().splitlines()[0] if fn.__doc__ else ""
            lines.append(f"- helpers.{pack}.{name}({', '.join(_params(fn))}) -- {doc}")
    return "\n".join(lines)

def _params(fn: Callable) -> List[str]:
    try:
        import inspect
        sig = inspect.signature(fn)
        return [str(p) for p in sig.parameters.values()]
    except (ValueError, TypeError):
        return []

def list_helpers(pack: str = None) -> List[str]:
    if pack:
        return sorted(_REGISTRY.get(pack, {}).keys())
    out: List[str] = []
    for p in sorted(_REGISTRY):
        for n in sorted(_REGISTRY[p]):
            out.append(f"{p}.{n}")
    return out

def help(name: str) -> str:
    pack, _, n = name.partition(".")
    fn = _REGISTRY.get(pack, {}).get(n)
    if fn is None:
        raise KeyError(f"helper {name} not registered")
    return (fn.__doc__ or "(no docstring)").strip()

# Auto-register on import (RF-66/67 parity)
try:
    from . import fs as _fs_mod
    for _n in ("read_file", "write_file", "exists", "ls", "mkdir_p"):
        register("fs", _n, getattr(_fs_mod, _n))
except Exception:
    pass
try:
    from . import sh as _sh_mod
    for _n in ("run", "run_batch"):
        register("sh", _n, getattr(_sh_mod, _n))
except Exception:
    pass
try:
    from . import json as _json_mod
    for _n in ("encode", "decode"):
        register("json", _n, getattr(_json_mod, _n))
except Exception:
    pass
try:
    from . import path as _path_mod
    for _n in ("basename", "dirname", "is_absolute", "join", "resolve", "root"):
        if hasattr(_path_mod, _n):
            register("path", _n, getattr(_path_mod, _n))
except Exception:
    pass
try:
    from . import time as _time_mod
    for _n in ("now", "sleep_ms"):
        register("time", _n, getattr(_time_mod, _n))
except Exception:
    pass
try:
    from . import text as _text_mod
    for _n in ("lines", "md_table"):
        if hasattr(_text_mod, _n):
            register("text", _n, getattr(_text_mod, _n))
except Exception:
    pass
try:
    from . import state as _state_mod
    for _n in ("set", "get", "keys"):
        register("state", _n, getattr(_state_mod, _n))
        if hasattr(_text_mod, _n):
            register("text", _n, getattr(_text_mod, _n))
except Exception:
    pass
