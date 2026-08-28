"""pyrepl state serializer (RF-82, RF-93/94, RNF-24, plan 3.4).

Python AGENT_STATE survives across turns through two files:
  * native: .agent/snapshots/agent_state.py   -- "AGENT_STATE = <repr>" round-trip
  * canonical JSON exchange: agent_state.json  -- shared with the Lua mode (M3b2)

Safety (RNF-24): NO pickle, NO eval. Restore uses ast.literal_eval, which
REJECTS hostile grammars by construction; the whitelist keeps only JSON-shaped
values (str/int/float/bool/None/list/dict) and caps depth at 32.
"""

import ast
import json
import os

MAX_DEPTH = 32


def whitelist(value, depth=0):
    """Return a JSON-shaped copy of value; non-JSON shapes are dropped."""
    if depth > MAX_DEPTH:
        return None
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, dict):
        out = {}
        for key, val in value.items():
            if not isinstance(key, (str, int, float, bool)):
                continue
            cleaned = whitelist(val, depth + 1)
            if cleaned is not None or val is None:
                out[str(key)] = cleaned
        return out
    if isinstance(value, (list, tuple)):
        return [whitelist(item, depth + 1) for item in value]
    return None  # functions, sets, bytes, modules, user objects


def _chmod_600(path):
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def dump_state(path, state):
    """Write the native repr snapshot; return the raw key count."""
    cleaned = whitelist(state) or {}
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("AGENT_STATE = " + repr(cleaned) + "\n")
    _chmod_600(path)
    return len(state)


def dump_state_json(path, state):
    """Write the canonical JSON exchange file (RF-93)."""
    cleaned = whitelist(state) or {}
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(cleaned, handle, ensure_ascii=False)
    _chmod_600(path)
    return 0


def restore_state(path, json_path=None, json_wins=False):
    """Restore native first, then merge the canonical JSON (RF-94).

    native snapshot wins same-key conflicts unless json_wins (json.mtime >
    native.mtime, computed host-side). A corrupt JSON file is skipped so the
    native state survives (fail-safe, RNF-24).
    """
    if not os.path.exists(path):
        state = {}
    else:
        with open(path, "r", encoding="utf-8") as handle:
            source = handle.read()
        rhs = source.split("=", 1)[1].strip() if "=" in source else source
        parsed = ast.literal_eval(rhs)  # never eval()
        if not isinstance(parsed, dict):
            raise ValueError("AGENT_STATE root must be a dict")
        state = whitelist(parsed) or {}
    if json_path and os.path.exists(json_path):
        try:
            with open(json_path, "r", encoding="utf-8") as handle:
                merged = json.load(handle)
            if isinstance(merged, dict):
                merged = whitelist(merged) or {}
                for key, value in merged.items():
                    if key not in state or json_wins:
                        state[key] = value
        except Exception:
            pass  # corrupt/exotic JSON: native state survives
    return state

# ---------------------------------------------------------------------------
# CLI self-check (unit tests spawn `python3 pyrepl_state.py --selfcheck <file>`)
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    import sys

    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "--selfcheck":
        import tempfile

        tmp = tempfile.mkdtemp()
        native = os.path.join(tmp, "agent_state.py")
        dumped = dump_state(native, {"a": 1, "fn": lambda: None, "deep": [[[1]]]})
        assert dumped == 3
        restored = restore_state(native)
        assert restored == {'a': 1, 'deep': [[[1]]]}
        print("selfcheck ok")

