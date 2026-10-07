// tests/unit/repl/jev_python_channel.test.ts
//
// RF-typesafeai-any-repl / RNF-typesafeai-channel-warm — the Jev score/gate snippets are
// PYTHON source. Before this module the provider executed them through the ACTIVE REPL's
// kernel, so only PYREPL worked: JSREPL ran Python through node ("empty_output") and
// LUAREPL had no kernel at all ("no_kernel"). The channel gives every REPL one Python
// execution lane, independent of the language the user is typing in.
//
// Every case below runs a REAL interpreter against a stub `helpers` package (offline,
// deterministic, no network): the layer under test is the transport, not the Jev service.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createJevPythonChannel,
  resetJevPythonChannel,
  type JevPythonChannel,
} from "../../../src/repl/jev_python_channel.js";

const PYTHON = process.env.PYREPL_PYTHON || "python3";
/** Stub helpers package: proves the PYTHONPATH/runtime-dir wiring without the heavy real package. */
let stubRoot = "";

function payloadOf(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

describe("jev_python_channel (RF-typesafeai-any-repl)", () => {
  let channel: JevPythonChannel;

  beforeAll(() => {
    stubRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jev-channel-"));
    fs.mkdirSync(path.join(stubRoot, "helpers"), { recursive: true });
    fs.writeFileSync(path.join(stubRoot, "helpers", "__init__.py"), "");
    fs.writeFileSync(
      path.join(stubRoot, "helpers", "jev_score.py"),
      [
        "import json",
        "",
        "def score_reflection(evidence):",
        '    print("DIAG:" + json.dumps({"seen": evidence.get("ok")}))',
        '    return {"score": 4.5, "reason": None}',
        "",
      ].join("\n"),
    );
    channel = createJevPythonChannel({ pythonBin: PYTHON, runtimeDir: stubRoot });
  });

  afterAll(() => {
    resetJevPythonChannel();
    fs.rmSync(stubRoot, { recursive: true, force: true });
  });

  it("T1: execute() returns the snippet stdout, so the caller can parse its JSON payload", async () => {
    const out = await channel.execute(
      [
        "import json",
        "from helpers import jev_score",
        'print(json.dumps(jev_score.score_reflection({"ok": True})))',
      ].join("\n"),
    );
    expect(JSON.parse(out.trim().split("\n").pop()!)).toEqual({ score: 4.5, reason: null });
  });

  it("T2: the stub helpers package resolves through the channel PYTHONPATH (runtimeDir wiring)", async () => {
    const out = await channel.execute("from helpers import jev_score\nprint(jev_score.__file__)");
    expect(out).toContain(path.join(stubRoot, "helpers", "jev_score.py"));
  });

  it("RNF-typesafeai-channel-warm: N calls reuse ONE interpreter (os.getpid is stable)", async () => {
    const first = (await channel.execute("import os\nprint(os.getpid())")).trim();
    const second = (await channel.execute("import os\nprint(os.getpid())")).trim();
    const third = (await channel.execute("import os\nprint(os.getpid())")).trim();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(Number(first)).toBeGreaterThan(0);
  });

  it("T3: resetJevPythonChannel() recycles the interpreter (fresh process on the next call)", async () => {
    const before = (await channel.execute("import os\nprint(os.getpid())")).trim();
    resetJevPythonChannel();
    const after = (await channel.execute("import os\nprint(os.getpid())")).trim();
    expect(after).not.toBe(before);
  });

  it("T4: a raising snippet is reported as structured JSON and the channel stays usable", async () => {
    const failed = await channel.execute("raise ValueError('boom')");
    expect(payloadOf(failed).error).toMatch(/ValueError: boom/);
    const after = await channel.execute("print('still-alive')");
    expect(after.trim()).toBe("still-alive");
  });

  it("T5: the snippet cannot print onto the protocol wire (its stdout is captured)", async () => {
    const out = await channel.execute("print('noise')\nprint('payload')");
    expect(out.trim()).toBe("noise\npayload");
  });

  it("T6: concurrent calls are serialized — each caller receives its OWN response", async () => {
    const [a, b, c] = await Promise.all([
      channel.execute("import time\ntime.sleep(0.01)\nprint('A')"),
      channel.execute("print('B')"),
      channel.execute("import time\ntime.sleep(0.005)\nprint('C')"),
    ]);
    expect(a.trim()).toBe("A");
    expect(b.trim()).toBe("B");
    expect(c.trim()).toBe("C");
  });

  it("T7: a missing runtime dir degrades to JSON without spawning an interpreter", async () => {
    resetJevPythonChannel();
    const degraded = createJevPythonChannel({ pythonBin: PYTHON, runtimeDir: "" });
    const out = await degraded.execute("print('never-runs')");
    expect(String(payloadOf(out).error)).toMatch(/runtime/i);
  });

  it("RNF-typesafeai-channel-resilience: a missing interpreter returns JSON instead of throwing", async () => {
    resetJevPythonChannel();
    const broken = createJevPythonChannel({
      pythonBin: path.join(stubRoot, "does-not-exist-python"),
      runtimeDir: stubRoot,
    });
    const out = await broken.execute("print('never-runs')");
    expect(typeof payloadOf(out).error).toBe("string");
    expect(String(payloadOf(out).error)).toMatch(/ENOENT|spawn|not found/i);
  });
});
