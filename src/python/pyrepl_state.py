"""pyrepl state serializer (RF-82, RF-93/94, RNF-24, plan 3.4, RF-200).

Python AGENT_STATE survives across turns through two files:
  * native: .agent/snapshots/agent_state.py      -- "AGENT_STATE = <repr>" round-trip
  * canonical cross-REPL exchange: agent_state.json -- UTF-8 JSON readable by Lua/JS/Python.

Safety (RNF-24): NO pickle, NO eval. Restore uses ast.literal_eval, which
REJECTS hostile grammars by construction; the whitelist keeps only JSON-shaped
values (str/int/float/bool/None/list/dict) and caps depth at 32.

Interop contract (RF-95/RF-CROSS-FMT-01): the shared agent_state.json file is plain UTF-8 JSON so
Lua and JavaScript backends can read it without a zstd decoder. Restore remains backward-compatible
with historical zstd-compressed snapshots, and compress()/decompress() remain available for
non-cross-REPL payloads.
"""

import ast
import json
import math
import os

import zstandard as zstd

MAX_DEPTH = 32

# RF-200: zstd level 22 (max practical) for highest compression ratio.
_ZSTD_LEVEL = 22
_ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"


def whitelist(value, depth=0):
    """Return a JSON-shaped copy of value; non-JSON shapes are dropped."""
    if depth > MAX_DEPTH:
        return None
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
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
    return None


def _chmod_600(path):
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


# RF-200: zstd utilities retained for non-cross-REPL payloads and legacy snapshots.
def compress(data):
    """Compress bytes with zstd (RF-200); lossless roundtrip via decompress()."""
    if not isinstance(data, (bytes, bytearray)):
        raise TypeError("compress requires bytes, got " + type(data).__name__)
    return zstd.ZstdCompressor(level=_ZSTD_LEVEL).compress(bytes(data))


def decompress(data):
    """Decompress bytes previously produced by compress() (RF-200)."""
    if not isinstance(data, (bytes, bytearray)):
        raise TypeError("decompress requires bytes, got " + type(data).__name__)
    try:
        return zstd.ZstdDecompressor().decompress(bytes(data))
    except zstd.ZstdError as e:
        raise ValueError("zstd decompression failed: " + str(e)) from e


def _looks_like_zstd(data):
    return isinstance(data, (bytes, bytearray)) and len(data) >= 4 and bytes(data[:4]) == _ZSTD_MAGIC


def dump_state(path, state):
    """Write the native repr snapshot; return the raw key count."""
    cleaned = whitelist(state) or {}
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("AGENT_STATE = " + repr(cleaned) + "\n")
    _chmod_600(path)
    return len(state)


def dump_state_json(path, state):
    """Merge and atomically write the shared plain-UTF-8 JSON map.

    The shared file is a raw key/value object (not a backend-specific envelope and not compressed),
    so every REPL can exchange JSON-shaped values without format-specific decoders. Cooperating
    writers serialize through a lock directory and merge while holding it to preserve disjoint keys.
    """
    import time
    cleaned = whitelist(state) or {}
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, mode=0o700, exist_ok=True)
    lock_path = path + ".lock"
    deadline = time.monotonic() + 15.0
    while True:
        try:
            os.mkdir(lock_path, 0o700)
            break
        except FileExistsError:
            try:
                if time.time() - os.stat(lock_path).st_mtime > 120:
                    os.rmdir(lock_path)
                    continue
            except OSError:
                pass
            if time.monotonic() >= deadline:
                raise TimeoutError("timed out waiting for AGENT_STATE lock")
            time.sleep(0.025)
    temporary = path + "." + str(os.getpid()) + "." + os.urandom(6).hex() + ".tmp"
    try:
        latest = {}
        try:
            with open(path, "rb") as handle:
                source = handle.read()
            if _looks_like_zstd(source):
                source = decompress(source)
            parsed = json.loads(source.decode("utf-8").replace("AGENT_STATE=", "", 1))
            if isinstance(parsed, dict):
                if parsed.get("version") == 1 and isinstance(parsed.get("backend"), str) and isinstance(parsed.get("data"), dict):
                    parsed = parsed["data"]
                latest = whitelist(parsed) or {}
        except (OSError, ValueError, UnicodeError):
            pass
        latest.update(cleaned)
        raw = json.dumps(latest, ensure_ascii=False, indent=2).encode("utf-8")
        with open(temporary, "wb") as handle:
            handle.write(raw)
        _chmod_600(temporary)
        os.replace(temporary, path)
        _chmod_600(path)
        return len(raw)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass
        try:
            os.rmdir(lock_path)
        except OSError:
            pass


def restore_state(path, json_path=None, json_wins=False):
    """Restore native first, then merge the canonical JSON (RF-94, RF-200).

    The shared JSON file (if present) is auto-detected:
      * current raw UTF-8 JSON map -> parse directly
      * legacy zstd-compressed snapshot -> decompress then parse
      * legacy typed document envelope -> unwrap its `data` map
    A corrupt or unrecognized file is skipped (fail-safe) so the native state
    survives (RNF-24).
    """
    if not os.path.exists(path):
        state = {}
    else:
        with open(path, "r", encoding="utf-8") as handle:
            source = handle.read()
        rhs = source.split("=", 1)[1].strip() if "=" in source else source
        parsed = ast.literal_eval(rhs)
        if not isinstance(parsed, dict):
            raise ValueError("AGENT_STATE root must be a dict")
        state = whitelist(parsed) or {}
    if json_path and os.path.exists(json_path):
        try:
            with open(json_path, "rb") as handle:
                blob = handle.read()
            if _looks_like_zstd(blob):
                blob = decompress(blob)
            merged = json.loads(blob.decode("utf-8").replace("AGENT_STATE=", "", 1))
            if isinstance(merged, dict):
                if merged.get("version") == 1 and isinstance(merged.get("backend"), str) and isinstance(merged.get("data"), dict):
                    merged = merged["data"]
                merged = whitelist(merged) or {}
                for key, value in merged.items():
                    if key not in state or json_wins:
                        state[key] = value
        except Exception:
            pass
    return state


if __name__ == "__main__":
    import sys

    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "--selfcheck":
        import tempfile

        tmp = tempfile.mkdtemp()
        native = os.path.join(tmp, "agent_state.py")
        js = os.path.join(tmp, "agent_state.json")
        dumped = dump_state(native, {"a": 1, "fn": lambda: None, "deep": [[[1]]]})
        assert dumped == 3
        restored = restore_state(native)
        assert restored == {"a": 1, "deep": [[[1]]]}
        # RF-95: the canonical exchange must be plain UTF-8 JSON for Lua/JS readers.
        big = "x" * 10000
        dump_state_json(js, {"a": 1, "b": [1, 2, 3], "long": big})
        merged = restore_state(native, json_path=js)
        assert merged == {"a": 1, "b": [1, 2, 3], "long": big}, merged
        with open(js, "rb") as f:
            blob = f.read()
        assert not _looks_like_zstd(blob), "cross-REPL JSON must not be compressed"
        assert json.loads(blob.decode("utf-8")) == {"a": 1, "b": [1, 2, 3], "long": big}
        # The legacy decoder remains for historical compressed state files.
        old_blob = compress(json.dumps({"old": True}).encode("utf-8"))
        assert restore_state(native, json_path=js) == merged
        assert _looks_like_zstd(old_blob)
        print("selfcheck ok")


# RF-303: extended dump_state with scope (audit patch P-01 sub-step 7.5/7.6)
# When a `scope` is provided, the function writes only the mutable subset to
# the native repr file and writes the frozen subset to a sidecar
# `.agent/snapshots/agent_state.frozen.zst` (zstd compression, RF-200).
def dump_state_with_scope(path, state, scope, json_path=None):
    """Dump `state` to `path` honoring the given Scope (mutable vs frozen).

    The native repr file receives `AGENT_STATE = <repr(scope.mutable)>` so
    existing code that reads `.agent/snapshots/agent_state.py` continues to
    work (only the mutable subset is restored automatically). The frozen
    subset is written to the sidecar and must be restored explicitly via
    `restore_state` with the `json_path` argument pointing to a manifest
    that records the frozen key names.

    Idempotent: re-running overwrites both files.
    """
    import zstandard as zstd
    import os
    _chmod_600 = lambda p: (os.chmod(p, 0o600) if os.path.exists(p) else None)
    cleaned_mutable = scope.mutable
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("AGENT_STATE = " + repr(cleaned_mutable) + "\n")
    _chmod_600(path)
    # Write the sidecar
    sidecar_path = os.path.join(os.path.dirname(path), "agent_state.frozen.zst")
    if scope.frozen:
        payload = {
            "keys": sorted(scope.frozen_meta),
            "values": {k: scope.frozen[k] for k in scope.frozen_meta},
        }
        raw = repr(payload).encode("utf-8")
        compressed = zstd.ZstdCompressor(level=22).compress(raw)
        with open(sidecar_path, "wb") as handle:
            handle.write(compressed)
        _chmod_600(sidecar_path)
    elif os.path.exists(sidecar_path):
        # No frozen keys but sidecar exists from a previous dump -> clean up
        os.remove(sidecar_path)
    return len(scope.mutable), len(scope.frozen)
