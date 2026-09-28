/**
 * tests/unit/learning-v3-cli-invoker.test.ts
 *
 * RF-2015 / RF-2006 / RF-2007 / RF-2004 / RNF-2011 / RNF-2006: the per-turn learner CLI invoker.
 *
 * Root cause under test: the invoker hardcoded `python3` and swallowed every failure
 * (`catch { return undefined }`), so in the live host the recommend pass silently never wrote
 * `recommendations.json` / `v3_status.json` and the `[RECOMMENDED_ACTIONS]` section could never render.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  pythonRootDir,
  runLearnerCli,
  runRecommendCli,
  runRecordTurnCli,
  resolveLearnerCommand,
  type LearnerExecute,
} from "../../src/repl/learning-v3.js";

let root: string;
interface ExecCall { command: string; argv: string[]; cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cli-"));
  fs.mkdirSync(path.join(root, ".agent", "learning"), { recursive: true });
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function recorder(stdout = '{"ok":true}\n') {
  const calls: ExecCall[] = [];
  const execute: LearnerExecute = (command, argv, options) => {
    calls.push({ command, argv, cwd: options.cwd, timeoutMs: options.timeoutMs, env: options.env });
    return stdout;
  };
  return { calls, execute };
}

describe("pythonRootDir (RF-2015)", () => {
  it("RF-2015: resolves the packaged learning package (ESM-safe: no __dirname ReferenceError)", () => {
    const dir = pythonRootDir();
    expect(fs.existsSync(path.join(dir, "learning", "recommend.py"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "learning", "universes.py"))).toBe(true);
  });
});

describe("resolveLearnerCommand (RF-2015)", () => {
  it("RF-2015: the REPL session interpreter wins over the bare python3 default, argv prefix preserved", () => {
    const r = resolveLearnerCommand({ pythonBin: "/opt/uv/toolchain/bin/python", argvPrefix: ["run", "--no-project", "python"] });
    expect(r.command).toBe("/opt/uv/toolchain/bin/python");
    expect(r.argvPrefix).toEqual(["run", "--no-project", "python"]);
  });

  it("RF-2015: falls back to PYREPL_PYTHON then to python3 with an EMPTY prefix", () => {
    expect(resolveLearnerCommand({ env: { PYREPL_PYTHON: "/custom/python3" } }).command).toBe("/custom/python3");
    expect(resolveLearnerCommand({ env: {} })).toEqual({ command: "python3", argvPrefix: [] });
  });

  it("RF-2015: an explicit session interpreter outranks PYREPL_PYTHON (the live REPL is the source of truth)", () => {
    expect(resolveLearnerCommand({ pythonBin: "/session/python", env: { PYREPL_PYTHON: "/env/python" } }).command)
      .toBe("/session/python");
  });
});

describe("runLearnerCli argv contract (RF-2006 / RF-2007)", () => {
  it("RF-2006: spawns the resolved interpreter with the uv prefix ahead of `-m learning.recommend`", () => {
    const { calls, execute } = recorder();
    runRecommendCli(root, "situation text", 4, {
      execute, pythonBin: "/opt/uv/toolchain/bin/python", argvPrefix: ["run", "--no-project", "python"], env: {},
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe("/opt/uv/toolchain/bin/python");
    expect(calls[0]!.argv).toEqual([
      "run", "--no-project", "python", "-m", "learning.recommend",
      "--project-root", root, "--env-text", "situation text", "--top-k", "4",
    ]);
    expect(calls[0]!.cwd).toBe(root);
  });

  it("RF-2007: forwards --top-k only when the caller resolved a K", () => {
    const a = recorder(); runRecommendCli(root, undefined, undefined, { execute: a.execute, env: {} });
    expect(a.calls[0]!.argv).not.toContain("--top-k");
    const b = recorder(); runRecommendCli(root, undefined, 3, { execute: b.execute, env: {} });
    expect(b.calls[0]!.argv.slice(-2)).toEqual(["--top-k", "3"]);
  });

  it("RF-2006: parses the LAST json line, tolerating interpreter noise on stdout", () => {
    const { execute } = recorder('warn: x\n{"ok":true,"mode":"recommend","floor":{"current":7,"required":20}}\n');
    expect(runRecommendCli(root, "t", undefined, { execute, env: {} }))
      .toEqual({ ok: true, mode: "recommend", floor: { current: 7, required: 20 } });
  });
});

describe("learner CLI failure observability (RNF-2011 / RNF-2006)", () => {
  it("RNF-2011: a spawn failure degrades to undefined, never throws, and reports mode/command/reason", () => {
    const failures: Array<{ mode: string; reason: string; command: string }> = [];
    const execute: LearnerExecute = () => { throw new Error("spawn python3 ENOENT"); };
    let out: Record<string, unknown> | undefined;
    expect(() => {
      out = runRecommendCli(root, "t", undefined, { execute, env: {}, onError: (i) => failures.push(i) });
    }).not.toThrow();
    expect(out).toBeUndefined();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ mode: "recommend", command: "python3" });
    expect(failures[0]!.reason).toContain("spawn python3 ENOENT");
  });

  it("RNF-2011: unparseable stdout (ModuleNotFoundError traceback) is reported, not silently ignored", () => {
    const failures: Array<{ reason: string }> = [];
    const { execute } = recorder("Traceback (most recent call last):\nModuleNotFoundError: No module named 'zstandard'\n");
    const out = runLearnerCli(["--record-turn", "--score", "5"], root, { execute, env: {}, onError: (i) => failures.push(i) });
    expect(out).toBeUndefined();
    expect(failures).toHaveLength(1);
    expect(failures[0]!.reason).toMatch(/json|parse/i);
  });

  it("RNF-2006: without an error sink the invoker still degrades silently, preserving the old contract", () => {
    const execute: LearnerExecute = () => { throw new Error("boom"); };
    expect(runRecommendCli(root, "t", undefined, { execute, env: {} })).toBeUndefined();
  });
});

describe("record-turn CLI wiring (RF-2004)", () => {
  it("RF-2004: forwards the mandatory reinforcement score and the turn payload verbatim", () => {
    const { calls, execute } = recorder();
    runRecordTurnCli(root, "situation body", "context body", 7, "turn-42", { execute, env: {} });
    expect(calls[0]!.argv).toEqual([
      "-m", "learning.recommend", "--project-root", root, "--record-turn", "--score", "7",
      "--env-text", "situation body", "--action-text", "context body", "--turn", "turn-42",
    ]);
  });

  it("RF-2004: an absent score rejects the pair locally — no subprocess, no error event", () => {
    const { calls, execute } = recorder();
    const failures: unknown[] = [];
    const out = runRecordTurnCli(root, "s", "a", undefined, undefined, { execute, env: {}, onError: (i) => failures.push(i) });
    expect(out).toBeUndefined();
    expect(calls).toHaveLength(0);
    expect(failures).toHaveLength(0);
  });
});
