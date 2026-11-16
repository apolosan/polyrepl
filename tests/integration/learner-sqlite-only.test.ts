// tests/integration/learner-sqlite-only.test.ts
//
// RF-3109 (+ RF-2004 / RF-2008 regression net): end to end through the REAL Python learner, every
// recorded turn lands in `.agent/learning/learning.sqlite` and nothing else: no universe/pair JSONL
// is written, whatever the retired `__polyrepl_bodies_enabled__` key says, and a recommendation
// reads its narratives back from SQLite. Deliberately no skips.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runRecommendCli, runRecordTurnCli, type LearnerExecute } from "../../src/repl/learning-v3.js";

const PYTHON = process.env.PYREPL_PYTHON ?? "python3";
const realExecute: LearnerExecute = (command, argv, o) =>
  execFileSync(command, argv, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, encoding: "utf8" });
const OPTS = () => ({ execute: realExecute, env: { ...process.env }, timeoutMs: 120_000 });

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-sqlite-only-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function jsonlFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".jsonl") && !e.name.startsWith("telemetry")) out.push(path.relative(root, p));
    }
  };
  walk(root);
  return out.sort();
}

function sqlCounts(): Record<string, number> {
  const db = path.join(root, ".agent", "learning", "learning.sqlite");
  const script = "import sqlite3,sys,json;c=sqlite3.connect(sys.argv[1]);" +
    "print(json.dumps({t:c.execute('SELECT COUNT(*) FROM '+t).fetchone()[0] for t in ('vectors','bodies','pairs')}))";
  return JSON.parse(execFileSync(PYTHON, ["-I", "-c", script, db], { encoding: "utf8" }));
}

describe.each([
  ["no state file", undefined],
  ["the retired flag set to false", false],
  ["the retired flag set to true", true],
])("RF-3109 learner store with %s", (_label, flag) => {
  beforeEach(() => {
    if (flag === undefined) return;
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_bodies_enabled__: flag }));
  });

  it("RF-3109: recorded turns live only in SQLite (vectors + bodies + pairs), never in JSONL", () => {
    for (let i = 0; i < 3; i++) {
      const res = runRecordTurnCli(root, `environment narrative ${i}`, `action narrative ${i}`, i - 1, undefined, OPTS()) as
        Record<string, unknown> | undefined;
      expect(res?.ok, JSON.stringify(res)).toBe(true);
    }
    expect(jsonlFiles()).toEqual([]);
    expect(sqlCounts()).toEqual({ vectors: 6, bodies: 6, pairs: 3 });
  }, 300_000);

  it("RF-2008: a recommendation above the floor renders action narratives read back from SQLite", () => {
    for (let i = 0; i < 22; i++) {
      runRecordTurnCli(root, `build environment ${i}`, `run the unit battery ${i}`, 6, undefined, OPTS());
    }
    const out = runRecommendCli(root, "build environment 3", 3, OPTS()) as Record<string, unknown> | undefined;
    expect(out?.active, JSON.stringify(out)).toBe(true);
    const texts = ((out?.recommendations as Array<{ text?: string }>) ?? []).map((r) => r.text ?? "");
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect(t).toMatch(/^run the unit battery \d+/);
    expect(jsonlFiles()).toEqual([]);
  }, 300_000);
});
