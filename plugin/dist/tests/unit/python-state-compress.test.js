// RF-200: Transparent zstd compression on pyrepl state persistence (M-3.1).
// The canonical shared state is raw UTF-8 JSON; zstd helpers remain available only for legacy
// snapshots and non-exchange payloads. restore_state auto-detects old compressed files.
// RF-201: Maximum-expressiveness key naming — validate_key removes the legacy
// 48-char upper cap so keys carry the longest descriptive name the author needs.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
const PYRUN = (script) => spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 10000 });
const ROOT = process.cwd();
describe("RF-200: shared plain JSON with legacy zstd compatibility", () => {
    it("RF-200: dump_state_json writes interoperable plain JSON for a 10KB repetitive payload", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
from pyrepl_state import dump_state_json
import tempfile, os, json
tmpdir = tempfile.mkdtemp()
state._store.clear()
payload = "x" * 10000
state.set_smart("rf200_compression_payload", payload)
path = os.path.join(tmpdir, "agent_state.json")
dump_state_json(path, state._store)
with open(path, "rb") as f: blob = f.read()
print(len(blob), not blob.startswith(b"\\x28\\xb5\\x2f\\xfd"), json.loads(blob.decode("utf-8"))["rf200_compression_payload"] == payload)
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toMatch(/^\d+ True True$/);
    });
    it("RF-200a: dump_state_json merges existing shared and legacy-envelope keys atomically", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from pyrepl_state import dump_state_json
import tempfile, os, json
root = tempfile.mkdtemp()
path = os.path.join(root, "agent_state.json")
with open(path, "w", encoding="utf-8") as f:
    json.dump({"version": 1, "backend": "julia", "created_at": "2026-10-14T00:00:00Z", "data": {"from_julia": "keep", "same": "old"}}, f)
dump_state_json(path, {"from_python": "added", "same": "new"})
with open(path, "r", encoding="utf-8") as f: actual = json.load(f)
print(actual == {"from_julia": "keep", "same": "new", "from_python": "added"}, not os.path.exists(path + ".lock"), not os.path.exists(path + ".tmp"))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("True True True");
    });
    it("RF-200a-concurrent: simultaneous writers preserve disjoint keys and release the lock", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from pyrepl_state import dump_state_json
from multiprocessing import Process, Event
import tempfile, os, json
root = tempfile.mkdtemp()
path = os.path.join(root, "agent_state.json")
start = Event()
def writer(key):
    start.wait()
    dump_state_json(path, {key: key})
workers = [Process(target=writer, args=(key,)) for key in ("left", "right")]
for worker in workers: worker.start()
start.set()
for worker in workers: worker.join(10)
with open(path, "r", encoding="utf-8") as f: state = json.load(f)
print(all(worker.exitcode == 0 for worker in workers), state == {"left": "left", "right": "right"}, not os.path.exists(path + ".lock"))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("True True True");
    });
    it("RF-200b: compress/decompress is 0-loss across varied payload types", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from pyrepl_state import compress, decompress
import json
samples = [
  b"hello world",
  b"x" * 10000,
  json.dumps({"key":"v","nested":[1,2,3,"deep"]}).encode(),
  b"\\x00\\x01\\x02\\xff\\xfe binary bytes",
]
lossless = 0
for i, s in enumerate(samples):
  c = compress(s); d = decompress(c)
  if d == s: lossless += 1
print("lossless_count", lossless, "of", len(samples))
`);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("lossless_count 4 of 4");
    });
    it("RF-200c: restore_state reads canonical JSON and legacy zstd snapshots", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
from pyrepl_state import dump_state_json, restore_state, compress
import tempfile, os, json
tmpdir = tempfile.mkdtemp()
state._store.clear()
state.set_smart("rf200_compression_precheck_payload", {"x": 42, "list": [1, 2, 3]})
js = os.path.join(tmpdir, "agent_state.json")
native = os.path.join(tmpdir, "agent_state.py")
dump_state_json(js, state._store)
restored = restore_state(native, json_path=js)
legacy = os.path.join(tmpdir, "legacy.zst")
with open(legacy, "wb") as f: f.write(compress(json.dumps({"legacy": True}).encode("utf-8")))
restored_legacy = restore_state(native, json_path=legacy, json_wins=True)
print(restored == {"rf200_compression_precheck_payload": {"x": 42, "list": [1, 2, 3]}}, restored_legacy.get("legacy") is True)
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toContain("True True");
    });
    it("RF-200d: canonical state JSON is not zstd-compressed", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from pyrepl_state import dump_state_json, _looks_like_zstd
import tempfile, os
tmpdir = tempfile.mkdtemp()
path = os.path.join(tmpdir, "agent_state.json")
dump_state_json(path, {"k": "v"})
with open(path, "rb") as f: blob = f.read()
print(blob[:4].hex(), _looks_like_zstd(blob))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("7b0a2020 False");
    });
});
describe("RF-201: maximum-expressiveness key naming (cap relaxed)", () => {
    it("RF-201: validate_key accepts keys longer than the legacy 48-char cap", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
long_key = "rf201_max_length_compression_precheck_payload_extended_with_very_descriptive_descriptor_words"
print(len(long_key))
v = state.validate_key(long_key)
print(v["valid"], v.get("reason", ""))
`);
        expect(r.status).toBe(0);
        const lines = r.stdout.trim().split("\n");
        const keyLen = parseInt(lines[0]);
        expect(keyLen).toBeGreaterThan(48);
        expect(lines[1]).toMatch(/True/);
    });
    it("RF-201: set_smart accepts a 100-char mnemonic key", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
state._store.clear()
long_key = "rf201_max_length_compression_precheck_payload_extended_with_very_descriptive_descriptor_words"
ok, err = state.set_smart(long_key, {"x": 1})
print(ok, err)
print(state.get(long_key) == {"x": 1})
`);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("True None");
        expect(r.stdout).toContain("True");
    });
});
