// tests/unit/repl/narrative-situation-survival.test.ts
//
// RF-NARR-SIT-01: the [SITUATION] prose survives its own phase lease. The
// production pre-script composition passes NO providerKey, so the narrative
// gate is INERT (rlm-wiring only gates when a providerKey is supplied) and the
// situation call runs IN PARALLEL with the reflection and the script — both on
// the wire from turn entry. The situation's phase cap starts at turn entry and
// fires at SITUATION_LADDER_LEASE_MS while the situation answer is still
// generating (measured provider latency ~10.5-14.5 s, median 10 546 ms) — a
// 10 s lease killed the section on nearly every real turn (journal
// 2026-11-11: "situation unavailable - NARRATIVE_DEADLINE_EXCEEDED:
// situation.query", degradation cause "situation degraded"). The same
// lease-vs-latency defect narrative-prose-survival fixed for the reflection.
// The lease must pay the measured answer window; 25 s is the pre-regression
// value that paid it.
//
// RF-NARR-SIT-02: the lease stays a real boundary — a situation answer arriving
// beyond it still degrades with a typed cause (never an unbounded wait).
import { afterEach, describe, expect, it } from "vitest";
import { narrativeQueryFor, resetNarrativeGateForTests } from "../../../src/repl/rlm-wiring.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { generateSituation } from "../../../src/repl/situation.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import {
  ladderPolicy,
  SITUATION_LADDER_LEASE_MS,
  STAGE_A_LEASE_MS,
} from "../../../src/repl/learner-pipeline.js";
import { NARRATIVE_RUNG_MS } from "../../../src/repl/narrative-budget.js";
import { makeClock, makeTimers, flush } from "../narrative-harness.js";

const SITUATION_TEXT = "The working copy is clean and the previous turn printed a greeting.";
const STAGE_A_PROSE =
  "1. [what] What does the script print? A greeting?\n" +
  "2. [why] Why probe the surface first? To confirm the REPL is alive?";

type Query = NonNullable<ReturnType<typeof narrativeQueryFor>>;

interface Attempt {
  opts: Record<string, unknown>;
  settle: (v: string | Error) => void;
}

function makeStallingRlm() {
  const attempts: Attempt[] = [];
  const rlm = {
    llmQuery: (_p: string, opts?: Record<string, unknown>) =>
      new Promise<string>((resolve, reject) => {
        const settle = (v: string | Error) => (v instanceof Error ? reject(v) : resolve(v));
        attempts.push({ opts: opts ?? {}, settle });
      }),
  };
  return { attempts, rlm };
}

/** The production pre-script composition (learner-pipeline startPreScriptNarrative):
 *  BOTH tasks share the pool and the deadline, NO providerKey — the gate is
 *  inert, so both calls are on the wire from turn entry. */
function startOverlapTasks() {
  const clock = makeClock();
  const timers = makeTimers();
  const deadline = createNarrativeDeadline({
    totalMs: 60_000,
    now: clock.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  const { attempts, rlm } = makeStallingRlm();
  const raw = narrativeQueryFor(rlm as never, undefined, deadline, {}, {
    now: clock.now,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  }) as Query;
  const stageATask = generateReflectionStageA(
    { input: "print('hi')", output: "", ok: true, stateKeys: [], durationMs: 0, scriptBytes: 12, outputBytes: 0, dumpOk: true },
    (prompt) =>
      deadline.run(
        "reflection.query",
        (signal) =>
          raw(prompt, {
            phase: "reflection.query",
            ...ladderPolicy("reflection.query", STAGE_A_LEASE_MS),
            signal,
          }),
        STAGE_A_LEASE_MS,
      ),
    "lua",
  );
  const situationTask = generateSituation(
    { envBody: "lang=lua rep=lua5.5", script: "print('hi')", language: "lua" },
    (prompt) =>
      deadline.run(
        "situation.query",
        (signal) =>
          raw(prompt, {
            phase: "situation.query",
            ...ladderPolicy("situation.query", SITUATION_LADDER_LEASE_MS),
            signal,
          }),
        SITUATION_LADDER_LEASE_MS,
      ),
    "en-us",
  );
  return { clock, timers, attempts, stageATask, situationTask };
}

afterEach(() => resetNarrativeGateForTests());

describe("RF-NARR-SIT-01: the situation prose survives its own phase lease on the parallel wire", () => {
  it("a situation answer at ~10.5 s inside the restored lease is published while the reflection runs", async () => {
    const { clock, timers, attempts, stageATask, situationTask } = startOverlapTasks();
    await flush();
    // No providerKey: BOTH calls reach the wire in parallel.
    expect(attempts.length).toBe(2);
    expect(attempts.map((a) => a.opts.phase)).toEqual(["reflection.query", "situation.query"]);
    expect(attempts[1]!.opts.timeoutMs).toBe(NARRATIVE_RUNG_MS[0]); // nominal rung hint only
    // The real-world kill: the 10 s situation cap fires while the answer is generating.
    clock.advance(10_000);
    timers.fireMs(10_000);
    // The provider answers at ~10.5 s (measured median 10 546 ms — just past the old cap).
    clock.advance(500);
    for (const a of attempts) {
      a.settle(a.opts.phase === "situation.query" ? SITUATION_TEXT : STAGE_A_PROSE);
    }
    const [stageA, situation] = await Promise.all([stageATask, situationTask]);
    expect(stageA.llmUsed).toBe(true);
    expect(situation.state).not.toBeNull();
    expect(situation.state!.text).toContain("working copy is clean");
    expect(situation.cause).toBeUndefined();
  });

  it("RF-NARR-SIT-02: a situation answer beyond the lease still degrades with a typed cause", async () => {
    const { clock, timers, attempts, stageATask, situationTask } = startOverlapTasks();
    await flush();
    expect(attempts.length).toBe(2);
    clock.advance(26_000); // past the restored lease boundary
    timers.fireMs(SITUATION_LADDER_LEASE_MS); // the lease is the only host enforcement
    for (const a of attempts) {
      a.settle(a.opts.phase === "situation.query" ? SITUATION_TEXT : STAGE_A_PROSE);
    }
    const [stageA, situation] = await Promise.all([stageATask, situationTask]);
    expect(stageA.llmUsed).toBe(true);
    expect(situation.state).toBeNull();
    expect(situation.cause).toBeDefined();
    expect(situation.notice).toContain("NARRATIVE_DEADLINE_EXCEEDED");
  });
});
