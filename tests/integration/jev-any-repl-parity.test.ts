// tests/integration/jev-any-repl-parity.test.ts
//
// RF-typesafeai-any-repl — regression net for the reported defect: with /polyrepl typesafeai on,
// the [REFLECTION] block degraded to "(Jev unavailable: empty_output)" in the JSREPL and to
// "no_kernel" in the LUAREPL, because the Jev snippets are PYTHON and were handed to the ACTIVE
// REPL kernel (node in JS mode, nothing in Lua mode). Only PYREPL worked.
//
// Two evidence layers:
//   - source wiring : every Jev kernel constructed by the non-Python tools is the Python channel
//   - behaviour     : the real channel drives the real provider to a parsed score
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createJevPythonChannel, resetJevPythonChannel } from "../../src/repl/jev_python_channel.js";
import { createJevScoreProvider } from "../../src/repl/jev_score_provider.js";

const PYTHON = process.env.PYREPL_PYTHON || "python3";
const TRANSPORT_FAILURES = ["empty_output", "no_kernel", "kernel_error", "invalid_json"];

/** Argument text of every call to callee(...) in a TS source, using balanced parentheses. */
function callArguments(source: string, callee: string): string[] {
  const found: string[] = [];
  let start = source.indexOf(callee + "(");
  while (start !== -1) {
    let depth = 0;
    let index = start + callee.length;
    for (; index < source.length; index += 1) {
      const char = source[index];
      if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(source.slice(start + callee.length + 1, index));
    start = source.indexOf(callee + "(", index);
  }
  return found;
}

const EVIDENCE = {
  ok: true,
  durationMs: 12,
  scriptBytes: 40,
  outputBytes: 8,
  stateKeys: ["alpha"],
  prevStateKeys: [],
};

describe("RF-typesafeai-any-repl: source wiring of the Jev kernels", () => {
  it("W1: luarepl.ts delegates Jev wiring to the pipeline, which builds every Jev kernel from the Python channel", () => {
    // Delegation: the backend hands the whole narrative phase to the shared pipeline.
    const backend = fs.readFileSync(path.resolve("src/tools/luarepl.ts"), "utf-8");
    expect(backend).toContain("runLearnerPipeline(");
    // Wiring: every Jev kernel the pipeline constructs is the Python channel
    // (gate/escalate kernel + score provider) — no undefined kernel left.
    const pipeline = fs.readFileSync(path.resolve("src/repl/learner-pipeline.ts"), "utf-8");
    expect(callArguments(pipeline, "createJevPythonChannel").length).toBeGreaterThanOrEqual(2);
    const providerArgs = callArguments(pipeline, "createJevScoreProvider");
    expect(providerArgs.length).toBeGreaterThanOrEqual(1);
    for (const arg of providerArgs) {
      expect(arg).toContain("createJevPythonChannel");
      expect(arg.trim()).not.toBe("undefined");
    }
    expect(pipeline).not.toMatch(/createJevScoreProvider\(\{\s*execute/);
  });

  it("W2: jsrepl.ts delegates Jev wiring to the pipeline, which builds every Jev kernel from the Python channel", () => {
    // Delegation: the backend hands the whole narrative phase to the shared pipeline.
    const backend = fs.readFileSync(path.resolve("src/tools/jsrepl.ts"), "utf-8");
    expect(backend).toContain("runLearnerPipeline(");
    // Wiring: every Jev kernel the pipeline constructs is the Python channel
    // (never the node session, never undefined).
    const pipeline = fs.readFileSync(path.resolve("src/repl/learner-pipeline.ts"), "utf-8");
    expect(callArguments(pipeline, "createJevPythonChannel").length).toBeGreaterThanOrEqual(2);
    const providerArgs = callArguments(pipeline, "createJevScoreProvider");
    expect(providerArgs.length).toBeGreaterThanOrEqual(1);
    for (const arg of providerArgs) {
      expect(arg).toContain("createJevPythonChannel");
      expect(arg).not.toContain("session.execute");
    }
    expect(pipeline).not.toMatch(/createJevScoreProvider\(\{\s*execute/);
  });
});

describe("RF-typesafeai-any-repl: the channel drives the score provider outside PYREPL", () => {
  let stubRoot = "";
  let channel = createJevPythonChannel();

  beforeAll(() => {
    stubRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jev-parity-"));
    fs.mkdirSync(path.join(stubRoot, "helpers"), { recursive: true });
    fs.writeFileSync(path.join(stubRoot, "helpers", "__init__.py"), "");
    fs.writeFileSync(
      path.join(stubRoot, "helpers", "jev_score.py"),
      [
        "import json",
        "",
        "def score_reflection(evidence):",
        '    print("DIAG:" + json.dumps({"ok": evidence.get("ok")}))',
        '    return {"score": -4.0, "reason": None}',
        "",
      ].join("\n"),
    );
    channel = createJevPythonChannel({ pythonBin: PYTHON, runtimeDir: stubRoot });
  });

  afterAll(() => {
    resetJevPythonChannel();
    fs.rmSync(stubRoot, { recursive: true, force: true });
  });

  it("B1: a LUAREPL/JSREPL turn now yields a real Jev score instead of a transport failure", async () => {
    const provider = createJevScoreProvider(channel);
    const result = await provider.scoreReflection(EVIDENCE);
    expect(result.score).toBe(-4);
    expect(result.reason).toBeUndefined();
    expect(TRANSPORT_FAILURES).not.toContain(result.reason);
  });

  // @slow: real interpreter + the heavy real helpers package import (~2 s cold) — the layer under
  // test is the transport, so AGENTS.md section 5 forbids stubbing it with a parallel reality.
  it("B2: the production PYTHONPATH wiring imports the REAL helpers package and its payload parses", async () => {
    resetJevPythonChannel();
    const realChannel = createJevPythonChannel({ pythonBin: PYTHON });
    const snippet = [
      "import json",
      "from helpers import jev_score",
      "assert callable(jev_score.score_reflection)",
      'print(json.dumps({"score": 3.0, "reason": None}))',
    ].join("\n");
    const raw = await realChannel.execute(snippet, 30000);
    expect(raw).toContain("3.0");
    const provider = createJevScoreProvider({ execute: async () => raw });
    const result = await provider.scoreReflection(EVIDENCE);
    expect(result.score).toBe(3);
    expect(TRANSPORT_FAILURES).not.toContain(result.reason);
  });
});
