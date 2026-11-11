// tests/unit/repl/narrative-provider-profiles.test.ts
//
// RF-NARR-PROFILE-01: the provider-behaviour matrix. The reasoning-budget
// profiles (boundable vs unboundable compat) are pinned by
// narrative-reasoning-bound.test.ts; THIS file pins the LATENCY and SHAPE
// profiles: a reasoning-only provider never publishes prose (the verbatim
// body IS the caller's verdict), a length-truncated provider never publishes
// half-written text (every rung is consumed first), and a LATE provider
// answer that lands after the phase cap is refused (refused-late) — with the
// phase-relative remaining time, the onLate signal for the journal (M5), and
// the truthful `budget` cause for the section.
import { describe, expect, it } from "vitest";
import { NarrativeTruncatedError, narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import {
  createNarrativeDeadline,
  NarrativeDeadlineExceededError,
  type NarrativeDeadlineRejection,
} from "../../../src/repl/narrative-deadline.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { makeClock, makeTimers, flush } from "../narrative-harness.js";

const PROSE =
  "1. [what] What was done? The agent printed a greeting.\n2. [reinforcement] Steady progress. [score:+7]";
const REASONING_ONLY = "[non-text-fallback]\nWe need answer only. Need produce final analysis.";
const TRUNCATED = "1. [wh";

const STAGE_INPUT = {
  input: "x",
  output: "",
  ok: true,
  stateKeys: [],
  durationMs: 0,
  scriptBytes: 1,
  outputBytes: 0,
  dumpOk: true,
};

type Query = NonNullable<ReturnType<typeof narrativeQueryFor>>;

function harnessTimers() {
  const clock = makeClock();
  const timers = makeTimers();
  return {
    clock,
    timers,
    ladder: {
      now: clock.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    },
  };
}

describe("RF-NARR-PROFILE-01: the provider-behaviour matrix", () => {
  it("a reasoning-only provider is returned verbatim and the section reports the cause", async () => {
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.resolve(REASONING_ONLY), "lua");
    expect(stageA.llmUsed).toBe(false);
    expect(stageA.cause).toBe("reasoning-only");

    const h = harnessTimers();
    let calls = 0;
    const rlm = {
      llmQuery: async () => {
        calls += 1;
        return REASONING_ONLY;
      },
    };
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, h.ladder) as Query;
    expect(await q("p", { phase: "reflection.query", leaseMs: 90_000 })).toBe(REASONING_ONLY);
    expect(calls).toBe(3); // every rung was consumed by the profile
  });

  it("a length-truncated provider is never published and the section reports `truncated`", async () => {
    const h = harnessTimers();
    let calls = 0;
    const rlm = {
      llmQuery: async (_p: string, opts?: Record<string, unknown>) => {
        calls += 1;
        (opts?.onResponse as ((m: { stopReason: string }) => void) | undefined)?.({ stopReason: "length" });
        return TRUNCATED;
      },
    };
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, h.ladder) as Query;
    const err = await q("p", { phase: "reflection.query", leaseMs: 90_000, rejectTruncated: true }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(NarrativeTruncatedError);
    expect(calls).toBe(3);
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.reject(err), "lua");
    expect(stageA.llmUsed).toBe(false);
    expect(stageA.cause).toBe("truncated");
  });

  it("a late answer after the phase cap is refused-late: phase-relative remaining, onLate fired, truthful budget cause", async () => {
    const clock = makeClock();
    const timers = makeTimers();
    const rejections: NarrativeDeadlineRejection[] = [];
    const late: Array<{ phase: string; elapsedMs: number }> = [];
    const deadline = createNarrativeDeadline({
      totalMs: 60_000,
      now: clock.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
      onReject: (r: NarrativeDeadlineRejection) => rejections.push(r),
      // M5: the refused-late detector for the journal
      onLate: (info: { phase: string; elapsedMs: number }) => late.push(info),
    } as never);
    let settle: ((v: string) => void) | undefined;
    const out = deadline.run("reflection.query", () => new Promise<string>((r) => { settle = r; }), 26_000);
    await flush();
    clock.advance(26_000);
    timers.fireMs(26_000);
    const err = await out.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NarrativeDeadlineExceededError);
    // M5: the cap expiry is a phase-cap (the pool itself is not exhausted)...
    expect((err as NarrativeDeadlineExceededError).abortedBy).toBe("phase-cap");
    // ...reported with the PHASE-relative remaining (0 at the cap) and the
    // pool-relative elapsed.
    expect(rejections[0]).toMatchObject({
      phase: "reflection.query",
      abortedBy: "phase-cap",
      remainingMs: 0,
      elapsedMs: 26_000,
    });
    // The answer lands at 30 s — AFTER the cap: never published, but detected.
    clock.advance(4_000);
    settle!("LATE-ANSWER");
    await flush();
    expect(late).toEqual([{ phase: "reflection.query", elapsedMs: 30_000 }]);
    // The section reports the truthful budget cause (never `provider`).
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.reject(err), "lua");
    expect(stageA.cause).toBe("budget");
    expect(stageA.llmUsed).toBe(false);
  });
});
