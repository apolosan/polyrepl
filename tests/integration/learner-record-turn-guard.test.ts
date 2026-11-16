// tests/integration/learner-record-turn-guard.test.ts
//
// RF-3108 / RNF-2008 (+ RF-2004 regression net): end to end through the REAL Python learner
// (`python -m learning.recommend --record-turn`). When the sub-LLM produced no [SITUATION], the
// host forwards `envText: undefined`; that turn — and a turn with an out-of-range score — must
// leave `.agent/learning/learning.sqlite` without any pair. Deliberately no skips.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runRecordTurnCli, type LearnerExecute } from "../../src/repl/learning-v3.js";

/** A real subprocess executor (no mock): the turn really runs the Python learner. */
const realExecute: LearnerExecute = (command, argv, o) =>
  execFileSync(command, argv, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, encoding: "utf8" });

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-guard-e2e-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function record(envText: string | undefined, score: number): Record<string, unknown> | undefined {
  return runRecordTurnCli(root, envText, "executed script: print(1)", score, undefined, {
    execute: realExecute, env: { ...process.env }, timeoutMs: 120_000,
  }) as Record<string, unknown> | undefined;
}

function pairRows(): number {
  const db = path.join(root, ".agent", "learning", "learning.sqlite");
  if (!fs.existsSync(db)) return 0;
  const out = execFileSync(process.env.PYREPL_PYTHON ?? "python3", ["-I", "-c",
    `import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute("SELECT COUNT(*) FROM pairs").fetchone()[0])`, db],
  { encoding: "utf8" });
  return Number(out.trim());
}

describe("RF-3108 record-turn guard through the real Python learner", () => {
  it.each([
    ["a missing [SITUATION] (envText undefined)", undefined],
    ["an empty [SITUATION]", ""],
    ["a whitespace-only [SITUATION]", " \n\t "],
  ])("RF-3108: %s records no pair and reports the environment as the reason", (_label, envText) => {
    const res = record(envText, 5);
    expect(res?.ok).toBe(false);
    expect(String((res?.pair as Record<string, unknown> | undefined)?.error ?? "")).toMatch(/env/i);
    expect(pairRows()).toBe(0);
  }, 150_000);

  it("RNF-2008: an out-of-range reinforcement score records no pair", () => {
    const res = record("a real environment narrative", 50);
    expect(res?.ok).toBe(false);
    expect(pairRows()).toBe(0);
  }, 150_000);

  it("RF-2004: a complete turn still records exactly one pair with its score", () => {
    const res = record("a real environment narrative", -7);
    expect(res?.ok).toBe(true);
    expect((res?.pair as Record<string, unknown>).score).toBe(-7);
    expect(pairRows()).toBe(1);
  }, 150_000);
});
