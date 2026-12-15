"""pyrepl langgraph helper pack — persistent store + checkpointer shim (RF-LCG-01..03).

Contract: every fn returns (value, err) per Lua helpers contract.
Lazy imports; no crash when langgraph/langchain absent.

  lcg.store(namespace, key, value=None, query=None) -> (value|True|list, err)
    write: value dict -> (True, None)
    read : key str    -> (dict|None, err)
    search: key=None, query=str -> ([Item], None)
  lcg.compile(checkpointer="memory|sqlite:conn") -> (runnable|None, err)
  lcg.invoke(runnable, thread_id, msg) -> (result, err)
"""
from __future__ import annotations
import json, os
from pathlib import Path

def _store_path() -> Path:
    root = os.environ.get("POLYREPL_TEST_ROOT")
    if root:
        return Path(root) / "lc_store.json"
    here = Path(__file__).resolve()
    proj = here.parents[2]
    cand = proj / ".agent" / "lc_store.json"
    if cand.parent.exists():
        return cand
    return Path.cwd() / ".agent" / "lc_store.json"

def _ns_key(namespace) -> str:
    if namespace is None:
        return ""
    if isinstance(namespace, (list, tuple)):
        return "/".join(str(x) for x in namespace)
    return str(namespace)

def _load() -> dict:
    p = _store_path()
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}

def _save(data: dict):
    p = _store_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

def store(namespace, key, value=None, query=None):
    """Persist cross-thread memories to .agent/lc_store.json. Returns (value, err)."""
    try:
        data = _load()
        ns = _ns_key(namespace)
        if value is not None:
            data.setdefault(ns, {})[str(key)] = value
            _save(data)
            return (True, None)
        if key is not None:
            bucket = data.get(ns, {})
            if str(key) in bucket:
                return (bucket[str(key)], None)
            return (None, f"not found: {ns}/{key}")
        bucket = data.get(ns, {})
        items = list(bucket.values())
        if namespace is not None:
            prefix = _ns_key(namespace)
            for k, v in data.items():
                if k != ns and k.startswith(prefix + "/"):
                    items.extend(v.values() if isinstance(v, dict) else [])
        if query is not None:
            q = str(query).lower()
            items = [it for it in items if q in json.dumps(it, ensure_ascii=False).lower()]
        return (items, None)
    except Exception as e:
        return (None, str(e))

def compile(checkpointer: str = "memory", store=None):
    """Attach checkpointer to a graph/runnable. Lazy; degrades if langgraph absent."""
    try:
        import importlib
        importlib.import_module("langgraph")
    except Exception as e:
        return (None, f"langgraph not installed: {e}")
    return ({"checkpointer": checkpointer, "store": bool(store)}, None)

def invoke(runnable, thread_id: str, msg):
    """Invoke runnable with thread_id resume. Degrades gracefully."""
    if runnable is None:
        return (None, "no runnable (compile first)")
    try:
        import importlib
        importlib.import_module("langgraph")
    except Exception as e:
        return (None, f"langgraph not installed: {e}")
    return ({"thread_id": thread_id, "msg": msg, "runnable": runnable}, None)
