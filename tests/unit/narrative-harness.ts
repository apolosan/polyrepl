// tests/unit/narrative-harness.ts
//
// Shared test harness for the narrative-phase batteries (docs/REGRESSION_FIX.md §6).
//
// It mirrors the harness already used by tests/unit/learner-pipeline-latency.test.ts
// (fake clock, fake timers, injectable sub-LLM query) but lives in its own module so the
// NEW batteries do not have to touch the locked one. It is NOT a test file: vitest only
// collects `tests/**/*.test.ts`.
//
// Every helper here is deterministic: no real sleeps, no real sub-LLM, no python.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { LEARNING_ACTIVE_KEY, rememberLearningActive } from "../../src/repl/learning-flag.js";
import type { LearnerPipelineInput } from "../../src/repl/learner-pipeline.js";

export const SPECIFIC = "The agent printed a greeting to the output.";
export const MERGE = "Earlier turns prepared the workspace. The agent printed a greeting.";
export const SITUATION_TEXT = "The working copy is clean and the previous turn succeeded.";
export const REFLECTION_SCORED =
  "1. [what] What was done? The agent printed a greeting.\n" +
  "2. [reinforcement] Steady progress on the task. [score:+7]";

/** Manual clock — the agent decides when time passes. */
export function makeClock(start = 0): {
  clock: { t: number };
  now: () => number;
  advance: (ms: number) => void;
} {
  const c = { t: start };
  return { clock: c, now: () => c.t, advance: (ms: number) => { c.t += ms; } };
}

/** Fake timers — a deadline only fires when the test fires it. */
export function makeTimers(): {
  pending: Array<{ fn: () => void; ms: number; cleared: boolean }>;
  setTimeoutFn: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn: (handle: unknown) => void;
  fireMs: (ms: number) => void;
} {
  const pending: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  return {
    pending,
    setTimeoutFn: (fn: () => void, ms: number) => {
      const h = { fn, ms, cleared: false };
      pending.push(h);
      return h;
    },
    clearTimeoutFn: (handle: unknown) => {
      (handle as { cleared: boolean }).cleared = true;
    },
    fireMs: (ms: number) => {
      for (const h of pending) {
        if (!h.cleared && h.ms === ms) {
          h.cleared = true;
          h.fn();
        }
      }
    },
  };
}

type Canned = string | Error | (() => string);

export function kindOf(prompt: string): string {
  if (prompt.includes("SITUATION CAPTURE")) return "situation";
  if (prompt.includes("PREVIOUS GENERAL")) return "merge";
  if (prompt.includes("ACTION EVIDENCE")) return "specific";
  return "reflection";
}

/**
 * Controllable fake sub-LLM. A canned value resolves at once; "pend" (the default for an
 * unknown kind) stays pending until the test releases it — the harness for concurrency
 * assertions ("the situation starts while the reflection is still running").
 */
export function makeFakeQuery(clock: { t: number }): {
  query: (prompt: string) => Promise<string>;
  starts: string[];
  ends: string[];
  canned: Map<string, Canned | "pend">;
  kinds: () => string[];
  release: (kind: string, v: string) => void;
} {
  const starts: string[] = [];
  const ends: string[] = [];
  const canned = new Map<string, Canned | "pend">();
  const releasers = new Map<string, Array<(v: string) => void>>();
  const query = (prompt: string): Promise<string> => {
    const kind = kindOf(prompt);
    starts.push(`${kind}@${clock.t}`);
    const c = canned.get(kind);
    if (c instanceof Error) {
      ends.push(`${kind}@${clock.t}`);
      return Promise.reject(c);
    }
    if (typeof c === "function") {
      const v = c();
      ends.push(`${kind}@${clock.t}`);
      return Promise.resolve(v);
    }
    if (typeof c === "string") {
      ends.push(`${kind}@${clock.t}`);
      return Promise.resolve(c);
    }
    return new Promise<string>((resolve) => {
      const arr = releasers.get(kind) ?? [];
      arr.push((v: string) => {
        ends.push(`${kind}@${clock.t}`);
        resolve(v);
      });
      releasers.set(kind, arr);
    });
  };
  return {
    query,
    starts,
    ends,
    canned,
    kinds: () => starts.map((s) => s.split("@")[0] as string),
    release: (kind: string, v: string) => {
      const arr = releasers.get(kind) ?? [];
      releasers.set(kind, []);
      for (const r of arr) r(v);
    },
  };
}

export function makeWrites(): { calls: unknown[]; fn: (s: unknown) => Promise<void> } {
  const calls: unknown[] = [];
  return {
    calls,
    fn: async (s: unknown) => {
      calls.push(s);
    },
  };
}

export function tmpRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** True when the state file already opts the learner IN explicitly. */
function learnerExplicitlyOn(root: string): boolean {
  try {
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return false;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[LEARNING_ACTIVE_KEY] === true;
  } catch {
    return false;
  }
}

export function baseInput(
  tmp: string,
  clock: { t: number },
  timers: ReturnType<typeof makeTimers>,
  overrides: Partial<LearnerPipelineInput> = {},
): LearnerPipelineInput {
  // The shipped profile starts the unsupervised learner ON (RF-NARR-REG §5.5), so
  // the pipeline would reach the situation branch in every test. The harness turns
  // it OFF unless the test opted IN explicitly (rememberLearningActive(true, root)).
  if (!learnerExplicitlyOn(tmp)) rememberLearningActive(false, tmp);
  return {
    projectRoot: tmp,
    language: "lua",
    code: "print('hi')",
    ok: true,
    durationMs: 5,
    rawOutput: "hi\n",
    stateKeys: [],
    dumpOk: true,
    ctx: {},
    now: () => clock.t,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    turnEntryMs: clock.t,
    narrativeTotalMs: 12_000,
    jevKernel: null,
    readContext: async () => null,
    writeContext: async () => {},
    ...overrides,
  };
}

/** Drain microtasks without touching any timer (all deadline timers are fake). */
export async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
}
