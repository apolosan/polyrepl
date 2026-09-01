/**
 * tests/unit/pyrepl-state-bridge.test.ts
 *
 * RF-210 (state-bridge): the Python `helpers.state` module MUST write to the
 * kernel's `AGENT_STATE` global dict when present (production), so memory
 * registrations persist across turns AND bridge to the polyrepl snapshot path.
 *
 * Contract:
 *   - When `AGENT_STATE` exists in the module's globals(), state.set/get/keys
 *     operate on it (the bridge-injected kernel dict).
 *   - When `AGENT_STATE` is absent (unit-test isolation), state falls back to
 *     a private dict, so legacy behavior is preserved.
 *   - The bridge MUST NEVER leave the two stores out of sync: every write to
 *     `state.set` that targets the kernel MUST also be visible in `AGENT_STATE`.
 *
 * Why: the user reported (2026-08-31) that "agents in PYREPL are NOT registering
 * memories in AGENT_STATE". Root cause: the previous state.py wrote to a
 * module-level `_store` dict, bypassing the kernel's `AGENT_STATE` global, so
 * Python agents using `state.set(...)` saw their writes vanish on the next turn
 * and were absent from the persisted snapshot.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";

const projectRoot = path.resolve(import.meta.dirname, "../..");
const helpersRoot = path.join(projectRoot, "src", "python");

interface PyRun {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** Spawn python with a code string; capture stdout/stderr/exit code. */
function runPython(code: string, env: Record<string, string> = {}): Promise<PyRun> {
  return new Promise((resolve, reject) => {
    const py = process.env.PYREPL_TEST_PYTHON || "python3";
    const proc = spawn(py, ["-c", code], {
      cwd: helpersRoot,
      env: { ...process.env, ...env, PYTHONPATH: helpersRoot },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ stdout, stderr, code }));
  });
}

/** Helper: extract a JSON object from a stdout that mixes prints + JSON. */
function parseLastJson(stdout: string): unknown {
  const lines = stdout.trim().split("\n").reverse();
  for (const line of lines) {
    if (line.startsWith("{")) {
      try {
        return JSON.parse(line);
      } catch {
        /* keep searching */
      }
    }
  }
  throw new Error("no JSON object in stdout: " + stdout);
}

describe("RF-210: pyrepl state helper bridges to AGENT_STATE", () => {
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
  });
  afterEach(() => {
    process.chdir(originalCwd);
  });

  it("RF-210.1: state.set writes to AGENT_STATE when AGENT_STATE is in globals", async () => {
    // Simulates a polyrepl kernel: AGENT_STATE is a top-level dict, state is
    // imported alongside it. The write MUST land in AGENT_STATE.
    const code = `
import sys, json
AGENT_STATE = {"pre_existing": 1}
from helpers import state
state.set("fix_rf210_bridge_state", {"v": 42})
print(json.dumps({
  "in_agent_state": "fix_rf210_bridge_state" in AGENT_STATE,
  "value": AGENT_STATE.get("fix_rf210_bridge_state"),
  "pre_existing_preserved": AGENT_STATE.get("pre_existing") == 1,
}))
`;
    const r = await runPython(code);
    expect(r.code, "stderr=" + r.stderr).toBe(0);
    const j = parseLastJson(r.stdout) as Record<string, unknown>;
    expect(j.in_agent_state).toBe(true);
    expect(j.value).toEqual({ v: 42 });
    expect(j.pre_existing_preserved).toBe(true);
  }, 20_000);

  it("RF-210.2: state.get reads from AGENT_STATE when AGENT_STATE is in globals", async () => {
    const code = `
import sys, json
AGENT_STATE = {"seed": "from_kernel"}
from helpers import state
v = state.get("seed")
missing = state.get("absent", "default_value")
print(json.dumps({"seed": v, "missing": missing}))
`;
    const r = await runPython(code);
    expect(r.code, "stderr=" + r.stderr).toBe(0);
    const j = parseLastJson(r.stdout) as Record<string, unknown>;
    expect(j.seed).toBe("from_kernel");
    expect(j.missing).toBe("default_value");
  }, 20_000);

  it("RF-210.3: state.keys reflects AGENT_STATE keys", async () => {
    const code = `
import json
AGENT_STATE = {"alpha": 1, "beta": 2}
from helpers import state
state.set("fix_rf210_gamma_state_v1", 3)
keys = state.keys()
print(json.dumps({"sorted": keys}))
`;
    const r = await runPython(code);
    expect(r.code, "stderr=" + r.stderr).toBe(0);
    const j = parseLastJson(r.stdout) as { sorted: string[] };
    expect(j.sorted).toEqual(["alpha", "beta", "fix_rf210_gamma_state_v1"]);
  }, 20_000);

  it("RF-210.4: state writes survive a 'next turn' (separate Python process sees the snapshot)", async () => {
    // Turn 1: write into AGENT_STATE, then dump via the official serializer.
    const turn1 = `
import json, os
AGENT_STATE = {}
from helpers import state
state.set("rf210_persist_probe", "p1")
import pyrepl_state
path = "/tmp/rf210-agent_state.py"
os.makedirs(os.path.dirname(path), exist_ok=True)
n = pyrepl_state.dump_state(path, AGENT_STATE)
print(json.dumps({"written_keys": n, "file": path}))
`;
    const r1 = await runPython(turn1);
    expect(r1.code, "stderr=" + r1.stderr).toBe(0);

    // Turn 2: simulate restore in a fresh process via the official deserializer.
    const turn2 = `
import sys, json
sys.path.insert(0, ${JSON.stringify(helpersRoot)})
import pyrepl_state
# restore_state() is the canonical cross-process loader (RF-94/RF-200);
# it returns the dict so the caller assigns it to AGENT_STATE.
AGENT_STATE = pyrepl_state.restore_state("/tmp/rf210-agent_state.py")
print(json.dumps({"restored_key": AGENT_STATE.get("rf210_persist_probe")}))
`;
    const r2 = await runPython(turn2);
    expect(r2.code, "stderr=" + r2.stderr).toBe(0);
    const j = parseLastJson(r2.stdout) as { restored_key: string };
    expect(j.restored_key).toBe("p1");
  }, 30_000);

  it("RF-210.5: state falls back to private store when AGENT_STATE is absent", async () => {
    // Unit-test isolation: no AGENT_STATE in globals. Behavior must remain
    // usable so existing tests don't break.
    const code = `
import json
# No AGENT_STATE in scope.
from helpers import state
state.set("isolated_key", "isolated_value")
print(json.dumps({
  "readback": state.get("isolated_key"),
  "in_keys": "isolated_key" in state.keys(),
}))
`;
    const r = await runPython(code);
    expect(r.code, "stderr=" + r.stderr).toBe(0);
    const j = parseLastJson(r.stdout) as Record<string, unknown>;
    expect(j.readback).toBe("isolated_value");
    expect(j.in_keys).toBe(true);
  }, 20_000);

  it("RF-210.6: setting AGENT_STATE in the same scope AFTER first state import is detected", async () => {
    // Defensive: late binding. If a test or kernel injects AGENT_STATE after
    // state.py is imported, the next state.set call must still bridge.
    const code = `
import json
from helpers import state
state.set("before_attach", "v0")
AGENT_STATE = {"seed": "attached_late"}
state.set("after_attach", "v1")
print(json.dumps({
  "agent_state_after_attach": dict(AGENT_STATE),
  "state_get_before": state.get("before_attach"),
  "state_get_after": state.get("after_attach"),
}))
`;
    const r = await runPython(code);
    expect(r.code, "stderr=" + r.stderr).toBe(0);
    const j = parseLastJson(r.stdout) as Record<string, unknown>;
    // After AGENT_STATE is attached, all writes go there (kernel is the source
    // of truth). The "before_attach" write goes to private (since AGENT_STATE
    // didn't exist yet); "after_attach" goes to AGENT_STATE.
    expect(j.agent_state_after_attach).toEqual({
      seed: "attached_late",
      after_attach: "v1",
    });
    expect(j.state_get_before).toBe(null); // pre-attach write lost (AGENT_STATE is source of truth once attached)
    expect(j.state_get_after).toBe("v1");
  }, 20_000);
});
