"""
tests/unit/python/pyrepl_state_cross_repl_format.test.py

RF-95 + RF-200: the canonical cross-REPL JSON exchange file (agent_state.json)
MUST be readable by every backend without a language-specific dependency
(Lua has no zstd, only json.decode via pcall — backend-lua.ts:120-124).

Root cause under test: `pyrepl_state.dump_state_json` writes zstd-compressed
binary (magic 0x28b52ffd at line pyrepl_state.py:97); Lua's restore fails to
decode it. The fix is to make the cross-REPL file plain JSON
(agent_state.json = `{...}`) so json.decode(json.read(agent_state.json))
succeeds in Lua without any decoder dependency.

This test is NEW and additive — no existing test is modified (Restriction 15).
"""
import json
import os
import sys
import tempfile

import pyrepl_state as _state

_ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"

def _read(path):
    with open(path, "rb") as h:
        return h.read()

def test_cross_repl_json_is_plain_text_not_zstd():
    """RF-CROSS-FMT-01: dump_state_json emits plain JSON so all 3 REPLs can
    read it. The original zstd-on-disk format broke Lua's restoreSnippet (no
    zstd decoder)."""
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "agent_state.json")
        _state.dump_state_json(path, {"x": 1, "nested": {"y": [1, 2, 3]}})
        blob = _read(path)
        assert not blob.startswith(_ZSTD_MAGIC), (
            f"agent_state.json must NOT be zstd-compressed for cross-REPL "
            f"compatibility; got magic={blob[:4].hex()}"
        )
        # Round-trip via json: a plain JSON file MUST parse with json.loads
        # without any zstd step. This proves the cross-REPL contract.
        text = blob.decode("utf-8")
        parsed = json.loads(text)
        assert parsed == {"x": 1, "nested": {"y": [1, 2, 3]}}, (
            f"plain JSON round-trip mismatch: {parsed!r}"
        )

def test_cross_repl_json_restore_unchanged_after_format_change():
    """RF-CROSS-FMT-02: restore_state(json_path =...) still works for both
    plain and legacy zstd files. The format change is forward-compatible —
    existing zstd artifacts on disk remain readable."""
    with tempfile.TemporaryDirectory() as tmp:
        plain_path = os.path.join(tmp, "agent_state.json")
        legacy_path = os.path.join(tmp, "legacy_agent_state.json.zst")

        # Plain path
        _state.dump_state_json(plain_path, {"a": "hello", "b": [10, 20]})
        restored_plain = _state.restore_state(
            path =os.path.join(tmp, "agent_state.py"),
            json_path =plain_path,
            json_wins=False,
        )
        assert restored_plain == {"a": "hello", "b": [10, 20]}

        # Legacy zstd artifact (simulate an old session's on-disk file)
        import zstandard as zstd
        legacy_payload = json.dumps({"legacy": True, "v": 42}).encode("utf-8")
        with open(legacy_path, "wb") as h:
            h.write(zstd.ZstdCompressor(level=22).compress(legacy_payload))
        # restore_state must still auto-detect and decompress (whitelist
        # strips unrecognized shapes — keep schema minimal here).
        restored_legacy = _state.restore_state(
            path =os.path.join(tmp, "agent_state.py"),
            json_path =legacy_path,
            json_wins=True,
        )
        assert restored_legacy.get("legacy") is True
        assert restored_legacy.get("v") == 42

if __name__ == "__main__":
    test_cross_repl_json_is_plain_text_not_zstd()
    test_cross_repl_json_restore_unchanged_after_format_change()
    print("ok")
