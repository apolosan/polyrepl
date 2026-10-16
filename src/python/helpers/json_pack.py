"""json helper pack (RF-87/88, M3b3, plan §3.6). Lua helpers.json contract."""
import json as _stdlib_json

def encode(obj) -> tuple:
    try:
        return (_stdlib_json.dumps(obj, ensure_ascii=False), None)
    except (TypeError, ValueError) as e:
        return (None, str(e))

def decode(text: str) -> tuple:
    try:
        return (_stdlib_json.loads(text), None)
    except (TypeError, ValueError) as e:
        return (None, str(e))

def pretty(text: str) -> tuple:
    """Pretty-print a JSON string (2-space indent). Returns (text, err)."""
    try:
        return (_stdlib_json.dumps(_stdlib_json.loads(text), ensure_ascii=False, indent=2), None)
    except (TypeError, ValueError) as e:
        return (None, str(e))
