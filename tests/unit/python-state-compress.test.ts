// RF-200: Transparent zstd compression on pyrepl state persistence (M-3.1).
// Strategy + Decorator: compression wraps the canonical JSON exchange (.json file)
// produced by pyrepl_state.dump_state_json. Decompression in restore_state is
// transparent to callers (Rule 5: agent never sees compressed bytes).
// RF-201: Maximum-expressiveness key naming — validate_key removes the legacy
// 48-char upper cap so keys carry the longest descriptive name the author needs.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";

const PYRUN = (script: string) =>
  spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 10000 });

const ROOT = "/home/einar/Documentos/polyrepl";

describe("RF-200: pyrepl state compression (zstd, transparent)", () => {
  it("RF-200: dump_state_json compresses a 10KB repetitive payload to < 2KB", () => {
    const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
from pyrepl_state import dump_state_json
import tempfile, os
tmpdir = tempfile.mkdtemp()
state._store.clear()
payload = "x" * 10000
state.set_smart("rf200_compression_payload", payload)
path = os.path.join(tmpdir, "agent_state.json")
dump_state_json(path, state._store)
print(os.path.getsize(path))
`);
    expect(r.status).toBe(0);
    const sizeBytes = parseInt(r.stdout.trim());
    expect(sizeBytes).toBeLessThan(2000);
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

  it("RF-200c: restore_state transparently decompresses zstd JSON without manual call", () => {
    const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import state
from pyrepl_state import dump_state_json, restore_state
import tempfile, os
tmpdir = tempfile.mkdtemp()
state._store.clear()
state.set_smart("rf200_compression_precheck_payload", {"x": 42, "list": [1, 2, 3]})
js = os.path.join(tmpdir, "agent_state.json")
native = os.path.join(tmpdir, "agent_state.py")
dump_state_json(js, state._store)
restored = restore_state(native, json_path=js)
print(restored == {"rf200_compression_precheck_payload": {"x": 42, "list": [1, 2, 3]}})
`);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toContain("True");
  });

  it("RF-200d: zstd magic 0x28b52ffd prefixes the compressed file", () => {
    const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from pyrepl_state import dump_state_json
import tempfile, os
tmpdir = tempfile.mkdtemp()
path = os.path.join(tmpdir, "agent_state.json")
dump_state_json(path, {"k": "v"})
with open(path, "rb") as f: head = f.read(4)
print(head.hex())
`);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("28b52ffd");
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
    const keyLen = parseInt(lines[0]!);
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
