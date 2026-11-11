// tests/unit/repl/narrative-prose-survival.test.ts
//
// RF-NARR-PROSE-01: a stage-A answer arriving AFTER the rung hint (10 s) but
// INSIDE the phase lease (26 s) is PUBLISHED — the rung timeout is a provider
// hint, never a host kill; the phase cap is the section's bound.
//
// Measured defect (.agent/events.log 2026-11-11): the host timer cut rung 1 at
// 10 001 ms (ProviderAbortedError) while completed stage-A prose takes
// 7 080-9 574 ms and the median was 10 546 ms — every slow answer was destroyed.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { STAGE_A_LEASE_MS } from "../../../src/repl/learner-pipeline.js";
import { NARRATIVE_RUNG_MS } from "../../../src/repl/narrative-budget.js";
import { makeClock, makeTimers, tmpRoot, flush } from "../narrative-harness.js";
import { resetLearnerPipelineForTests } from "../../../src/repl/learner-pipeline.js";

const PROSE =
  "1. [what] What does the script print? A greeting?\n" +
  "2. [why] Why probe the surface first? To confirm the REPL is alive?";

type Query = NonNullable<ReturnType<typeof narrativeQueryFor>>;

interface Attempt {
  opts: Record<string, unknown>;
  settle: (value: string | Error) => void;
}

function makeStallingRlm(script?: (n: number) => string | Error | undefined) {
  const attempts: Attempt[] = [];
  const rlm = {
    llmQuery: (_prompt: string, opts?: Record<string, unknown>) =>
      new Promise<string>((resolve, reject) => {
        const settle = (v: string | Error) => (v instanceof Error ? reject(v) : resolve(v));
        const n = attempts.push({ opts: opts ?? {}, settle });
        const scripted = script?.(n);
        if (scripted !== undefined) settle(scripted);
      }),
  };
  return { attempts, rlm };
}

const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe("RF-NARR-PROSE-01: a slow-but-in-lease answer is published, never host-cut", () => {
  it("an answer at 10 500 ms inside the 26 s lease is published on rung 1 (calls.length 1)", async () => {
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
    const task = generateReflectionStageA(
      { input: "print('hi')", output: "", ok: true, stateKeys: [], durationMs: 0, scriptBytes: 12, outputBytes: 0, dumpOk: true },
      (prompt) =>
        deadline.run(
          "reflection.query",
          (signal) => raw(prompt, { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS, signal }),
          STAGE_A_LEASE_MS,
        ),
      "lua",
    );
    await flush();
    expect(attempts.length).toBe(1);
    // The rung budget is only a HINT to the provider — the host arms NO timer.
    expect(attempts[0]!.opts.timeoutMs).toBe(NARRATIVE_RUNG_MS[0]);
    expect(timers.pending.filter((t) => !t.cleared && t.ms === NARRATIVE_RUNG_MS[0])).toHaveLength(0);
    // The provider ignores the hint and answers at 10 500 ms — inside the lease.
    clock.advance(10_500);
    attempts[0]!.settle(PROSE);
    const stageA = await task;
    expect(stageA.llmUsed).toBe(true);
    expect(stageA.cause).toBeUndefined();
    expect(stageA.analysis).toMatch(/^1\. \[what\] .+\?$/m);
    expect(stageA.analysis).toMatch(/^2\. \[why\] .+\?$/m);
    expect(attempts.length).toBe(1);
    expect(stageA.analysis).not.toContain("analysis unavailable");
  });

  it("an answer at 17 500 ms inside the lease is still published (no escalation needed)", async () => {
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
    const task = generateReflectionStageA(
      { input: "print('hi')", output: "", ok: true, stateKeys: [], durationMs: 0, scriptBytes: 12, outputBytes: 0, dumpOk: true },
      (prompt) =>
        deadline.run(
          "reflection.query",
          (signal) => raw(prompt, { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS, signal }),
          STAGE_A_LEASE_MS,
        ),
      "lua",
    );
    await flush();
    clock.advance(17_500);
    attempts[0]!.settle(PROSE);
    const stageA = await task;
    expect(stageA.llmUsed).toBe(true);
    expect(attempts.length).toBe(1);
  });
});
