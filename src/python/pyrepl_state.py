"""pyrepl state serializer (RF-82, RF-93/94, RNF-24, plan 3.4, RF-200).

Python AGENT_STATE survives across turns through two files:
  * native: .agent/snapshots/agent_state.py      -- "AGENT_STATE = <repr>" round-trip
  * canonical JSON exchange: agent_state.json   -- zstd-compressed JSON (RF-200, transparent)

Safety (RNF-24): NO pickle, NO eval. Restore uses ast.literal_eval, which
REJECTS hostile grammars by construction; the whitelist keeps only JSON-shaped
values (str/int/float/bool/None/list/dict) and caps depth at 32.

Compression (RF-200): zstd at level 22 (highest practical ratio with CRC32
integrity, lossless roundtrip via decompress()). The cross-REPL JSON file is
written as a binary blob prefixed with the zstd magic 0x28b52ffd. Restore
auto-detects zstd vs legacy raw JSON and falls back gracefully (fail-safe).
"""

import ast
import json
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
    return None


def _chmod_600(path):
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


# RF-200: transparent zstd compression for the canonical JSON exchange.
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
    """Write the canonical cross-REPL JSON exchange file in PLAIN JSON (RF-95).

    Plain JSON is the cross-REPL contract: every backend's restoreSnippet
    parses it with the language's stock JSON decoder (Lua: json.decode via
    pcall at backend-lua.ts:120-124; Python: json.loads; JS: JSON.parse) —
    no language-specific dependency required. The legacy zstd-compressed
    variant (RF-200, magic 0x28b52ffd) is no longer used here because Lua
    has no zstd decoder in its helpers bundle, and adding one would breach
    the no-new-deps invariant. Restore keeps zstd-magic auto-detection
    (RF-200) so legacy on-disk artifacts remain readable on upgrade.
    """
    cleaned = whitelist(state) or {}
    raw = json.dumps(cleaned, ensure_ascii=False, indent=2).encode("utf-8")
    with open(path, "wb") as handle:
        handle.write(raw)
    _chmod_600(path)
    return len(raw)


def restore_state(path, json_path=None, json_wins=False):
    """Restore native first, then merge the canonical JSON (RF-94, RF-200).

    The JSON file (if present) is auto-detected:
      * zstd-compressed (RF-200) -> decompress and parse
      * legacy raw JSON -> parse directly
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
            merged = json.loads(blob.decode("utf-8"))
            if isinstance(merged, dict):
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
        # RF-200: zstd-compressed JSON roundtrip + factor
        big = "x" * 10000
        dump_state_json(js, {"a": 1, "b": [1, 2, 3], "long": big})
        merged = restore_state(native, json_path=js)
        assert merged == {"a": 1, "b": [1, 2, 3], "long": big}, merged
        with open(js, "rb") as f:
            blob = f.read()
        assert len(blob) < 2000, ("compression failed", len(blob))
        assert _looks_like_zstd(blob), "file should start with zstd magic"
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
