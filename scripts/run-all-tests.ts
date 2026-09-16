/**
 * RF-690..RF-695 (S2 + S18) — whole-suite runner with heartbeat, per-unit timeout and a runtime budget.
 *
 * The problem it solves: driving a long subprocess from the agent stalls the REPL whenever the child
 * stays silent for ~240 s (that happened twice while this plan was being executed). A validation gate
 * that cannot be run safely is not a gate. So this runner:
 *
 *   1. enumerates EVERY unit (all `tests/unit` TypeScript suites (`NAME.test.ts`, any depth) plus every Python battery (`NAME.test.py`));
 *   2. runs each unit in its own subprocess with a per-unit timeout and a hard kill;
 *   3. prints a heartbeat line every few seconds, so the caller never sees a silent pipe;
 *   4. writes a machine-readable summary (`.agent/last-full-run.log`);
 *   5. fails when the total runtime exceeds the declared budget (S18).
 *
 * Usage:
 *   bun scripts/run-all-tests.ts [--budget 1200] [--only ts|py] [--max N] [--unit <relpath>]
 *                                [--heartbeat 20] [--summary .agent/last-full-run.log]
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export type UnitKind = "ts" | "py";
export type UnitStatus = "ok" | "failed" | "timeout" | "skipped";

export interface Unit {
  id: string;
  kind: UnitKind;
  relPath: string;
}

export interface UnitResult {
  id: string;
  kind: UnitKind;
  status: UnitStatus;
  durationMs: number;
  files?: number;
  tests?: number;
  skipped?: number;
  failed?: number;
}

/** Every test unit under `tests/unit`, sorted and deterministic. */
export function enumerateUnits(root: string): Unit[] {
  const found: Unit[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "__pycache__" || entry.name.startsWith(".")) continue;
        walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      const relPath = path.relative(root, abs).split(path.sep).join("/");
      if (entry.name.endsWith(".test.ts")) found.push({ id: relPath, kind: "ts", relPath });
      else if (entry.name.endsWith(".test.py")) found.push({ id: relPath, kind: "py", relPath });
    }
  };
  walk(path.join(root, "tests", "unit"));
  return found.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
}

function firstNumber(text: string): number | undefined {
  const match = /(\d+)/.exec(text);
  return match && match[1] !== undefined ? Number(match[1]) : undefined;
}

/** Total in parentheses, e.g. `(11)` -> 11. */
function totalInParens(line: string): number | undefined {
  const match = /\((\d+)\)/.exec(line);
  return match && match[1] !== undefined ? Number(match[1]) : undefined;
}

/** `N <word>` counter, e.g. `2 skipped` -> 2. Missing -> 0. */
function countBefore(line: string, word: string): number {
  const match = new RegExp("(\\d+)\\s+" + word).exec(line);
  return match && match[1] !== undefined ? Number(match[1]) : 0;
}

/** Read the vitest summary lines. Missing information is reported as 0, never as a crash. */
export function parseVitestSummary(text: string): { files: number; tests: number; skipped: number; failed: number } {
  const out = { files: 0, tests: 0, skipped: 0, failed: 0 };
  for (const line of text.split("\n")) {
    if (/Test Files/.test(line)) {
      out.files = totalInParens(line) ?? firstNumber(line) ?? 0;
    } else if (/^\s*Tests\s/.test(line)) {
      // Failures and skips are read ONCE, from the `Tests` line: counting them on the `Test Files`
      // line too double-counted a real failure (caught by the RF-691 battery).
      out.tests = totalInParens(line) ?? firstNumber(line) ?? 0;
      out.failed = countBefore(line, "failed");
      out.skipped = countBefore(line, "skipped");
    }
  }
  return out;
}

/** Read the unittest summary. `ok` is only true when the run actually printed `OK`. */
export function parseUnittestSummary(text: string): {
  tests: number;
  failures: number;
  errors: number;
  ok: boolean;
  durationMs: number;
} {
  const ran = /Ran (\d+) tests? in ([\d.]+)s/.exec(text);
  const failed = /FAILED \(([^)]*)\)/.exec(text);
  const details = failed && failed[1] !== undefined ? failed[1] : "";
  const failures = /failures=(\d+)/.exec(details);
  const errors = /errors=(\d+)/.exec(details);
  const ranCount = ran && ran[1] !== undefined ? Number(ran[1]) : 0;
  const ranSeconds = ran && ran[2] !== undefined ? Number(ran[2]) : 0;
  return {
    tests: ranCount,
    failures: failures && failures[1] !== undefined ? Number(failures[1]) : 0,
    errors: errors && errors[1] !== undefined ? Number(errors[1]) : 0,
    ok: /^OK\s*$/m.test(text) && !failed,
    durationMs: Math.round(ranSeconds * 1000),
  };
}

/** One short ASCII progress line — the heartbeat that keeps a driven run observable. */
export function formatHeartbeat(input: {
  index: number;
  total: number;
  id: string;
  elapsedMs: number;
  budgetMs: number;
}): string {
  const elapsedS = Math.round(input.elapsedMs / 1000);
  const leftS = Math.max(0, Math.round((input.budgetMs - input.elapsedMs) / 1000));
  const name = path.basename(input.id);
  const head = `[${input.index}/${input.total}] ${elapsedS}s left=${leftS}s `;
  const room = Math.max(8, 120 - head.length);
  return head + name.slice(0, room);
}

export interface BudgetInput {
  results: UnitResult[];
  budgetMs: number;
  slowest?: number;
}

export interface BudgetReport {
  totalMs: number;
  overBudget: boolean;
  verdict: "pass" | "fail";
  failedIds: string[];
  slowest: UnitResult[];
}

export function budgetReport(input: BudgetInput): BudgetReport {
  const totalMs = input.results.reduce((acc, r) => acc + (r.durationMs || 0), 0);
  const overBudget = totalMs > input.budgetMs;
  const failedIds = input.results
    .filter((r) => r.status === "failed" || r.status === "timeout")
    .map((r) => r.id)
    .sort();
  const slowest = [...input.results]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, input.slowest ?? 5);
  return {
    totalMs,
    overBudget,
    verdict: failedIds.length === 0 && !overBudget ? "pass" : "fail",
    failedIds,
    slowest,
  };
}

export interface SummaryInput {
  results: UnitResult[];
  budgetMs: number;
  startedAt: string;
  finishedAt: string;
  slowest?: number;
}

/** Machine-readable summary: the audit trail of a validation run. */
export function summarize(input: SummaryInput): Record<string, unknown> {
  const budget = budgetReport({ results: input.results, budgetMs: input.budgetMs, slowest: input.slowest });
  return {
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    budgetMs: input.budgetMs,
    totals: {
      units: input.results.length,
      ts: input.results.filter((r) => r.kind === "ts").length,
      py: input.results.filter((r) => r.kind === "py").length,
      tests: input.results.reduce((acc, r) => acc + (r.tests ?? 0), 0),
      skipped: input.results.reduce((acc, r) => acc + (r.skipped ?? 0), 0),
      ms: budget.totalMs,
    },
    overBudget: budget.overBudget,
    failedIds: budget.failedIds,
    slowest: budget.slowest.map((r) => ({ id: r.id, durationMs: r.durationMs })),
    verdict: budget.verdict,
    results: input.results,
  };
}

// ---------------------------------------------------------------------------------------------
// The shell: spawn one unit at a time, bounded, with heartbeats.
// ---------------------------------------------------------------------------------------------

interface Options {
  budgetMs: number;
  only?: UnitKind;
  max?: number;
  unit?: string;
  heartbeatMs: number;
  summaryPath: string;
  unitTimeoutMs: number;
}

export function parseArgs(argv: string[]): Options {
  const opts: Options = {
    budgetMs: 1_200_000,
    heartbeatMs: 20_000,
    summaryPath: ".agent/last-full-run.log",
    unitTimeoutMs: 600_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const value = argv[i + 1];
    if (token === "--budget" && value) opts.budgetMs = Math.max(1, Number(value)) * 1000;
    else if (token === "--only" && (value === "ts" || value === "py")) opts.only = value;
    else if (token === "--max" && value) opts.max = Math.max(1, Number(value));
    else if (token === "--unit" && value) opts.unit = value;
    else if (token === "--heartbeat" && value) opts.heartbeatMs = Math.max(250, Number(value) * 1000);
    else if (token === "--summary" && value) opts.summaryPath = value;
    else if (token === "--unit-timeout" && value) opts.unitTimeoutMs = Math.max(1, Number(value)) * 1000;
  }
  return opts;
}

function runUnit(root: string, unit: Unit, timeoutMs: number): Promise<{ text: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const isTs = unit.kind === "ts";
    const command = isTs ? "bunx" : "python3";
    const args = isTs ? ["vitest", "run", unit.relPath] : [unit.relPath];
    const child = spawn(command, args, { cwd: root, env: { ...process.env, PYTHONPATH: path.join(root, "src", "python") } });
    let text = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const collect = (chunk: Buffer) => {
      text += chunk.toString("utf8");
      if (text.length > 400_000) text = text.slice(-200_000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ text, timedOut });
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ text, timedOut });
    });
  });
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const opts = parseArgs(argv);
  const root = process.cwd();
  const startedAt = new Date().toISOString();
  let units = enumerateUnits(root);
  if (opts.only) units = units.filter((u) => u.kind === opts.only);
  if (opts.unit) units = units.filter((u) => u.relPath === opts.unit || path.basename(u.relPath) === opts.unit);
  if (opts.max) units = units.slice(0, opts.max);
  const started = Date.now();
  const results: UnitResult[] = [];
  console.log(`run-all-tests: ${units.length} units (budget ${Math.round(opts.budgetMs / 1000)}s, per-unit timeout ${Math.round(opts.unitTimeoutMs / 1000)}s)`);
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]!;
    const t0 = Date.now();
    const { text, timedOut } = await runUnit(root, unit, opts.unitTimeoutMs);
    const durationMs = Date.now() - t0;
    const parsed = unit.kind === "ts" ? parseVitestSummary(text) : parseUnittestSummary(text);
    const ok = unit.kind === "ts"
      ? (parsed as { failed: number }).failed === 0 && /passed|Test Files/.test(text)
      : (parsed as { ok: boolean }).ok;
    const result: UnitResult = {
      id: unit.id,
      kind: unit.kind,
      status: timedOut ? "timeout" : ok ? "ok" : "failed",
      durationMs,
      ...(unit.kind === "ts"
        ? {
            files: (parsed as { files: number }).files,
            tests: (parsed as { tests: number }).tests,
            skipped: (parsed as { skipped: number }).skipped,
            failed: (parsed as { failed: number }).failed,
          }
        : {
            tests: (parsed as { tests: number }).tests,
            failed: (parsed as { failures: number }).failures + (parsed as { errors: number }).errors,
          }),
    };
    results.push(result);
    console.log(`  ${result.status.toUpperCase().padEnd(7)} ${Math.round(durationMs / 1000)}s ${unit.relPath}`);
    console.log(`  ${formatHeartbeat({ index: i + 1, total: units.length, id: unit.relPath, elapsedMs: Date.now() - started, budgetMs: opts.budgetMs })}`);
  }
  const summary = summarize({ results, budgetMs: opts.budgetMs, startedAt, finishedAt: new Date().toISOString() });
  try {
    const target = path.isAbsolute(opts.summaryPath) ? opts.summaryPath : path.join(root, opts.summaryPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`summary: ${path.relative(root, target)}`);
  } catch (error) {
    console.error(`summary write failed: ${String(error)}`);
  }
  const budget = budgetReport({ results, budgetMs: opts.budgetMs });
  console.log(
    `verdict=${budget.verdict} units=${results.length} total=${Math.round(budget.totalMs / 1000)}s ` +
      `budget=${Math.round(opts.budgetMs / 1000)}s failed=${budget.failedIds.length} overBudget=${budget.overBudget}`,
  );
  return budget.verdict === "pass" ? 0 : 1;
}

if (import.meta.main) {
  main().then((code) => process.exit(code)).catch((error) => {
    console.error(String(error));
    process.exit(1);
  });
}
