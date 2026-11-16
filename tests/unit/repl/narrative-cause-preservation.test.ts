// tests/unit/repl/narrative-cause-preservation.test.ts
//
// RF-NARR-CAUSE-02: the FIRST substantive failure's cause is carried onto the
// thrown error, so the envelope stops saying "budget" when the truth is
// reasoning-only or truncated. `budget` survives only when there was NO
// substantive failure.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { NarrativeTruncatedError, narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { NarrativeDeadlineExceededError } from "../../../src/repl/narrative-deadline.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { makeClock, makeTimers, flush } from "../narrative-harness.js";
import { resetLearnerPipelineForTests } from "../../../src/repl/learner-pipeline.js";

const REASONING_ONLY = "[non-text-fallback]\nWe need answer only. Need produce final analysis.";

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

const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

describe("RF-NARR-CAUSE-02: the first substantive cause survives the refusal", () => {
  it("a reasoning-only rung 1 followed by a refused escalation reports reasoning-only (not budget)", async () => {
    const h = harnessTimers();
    const { attempts, rlm } = makeStallingRlm();
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, h.ladder) as Query;
    const out = q("p", { phase: "reflection.query", leaseMs: 15_000, rejectTruncated: true }).catch(
      (e: unknown) => e,
    );
    await flush();
    h.clock.advance(14_000);
    attempts[0]!.settle(REASONING_ONLY); // the rung answered reasoning-only at 14 s
    const err = (await out) as NarrativeDeadlineExceededError;
    expect(err).toBeInstanceOf(NarrativeDeadlineExceededError);
    expect(err.firstCause).toBe("reasoning-only");
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.reject(err), "lua");
    expect(stageA.cause).toBe("reasoning-only");
    expect(stageA.llmUsed).toBe(false);
  });

  it("a provider error on rung 1 is never relabelled `budget` (guard)", async () => {
    const h = harnessTimers();
    // RF-3117 (2026-11-16, exception d: owner-approved I4 — transient provider errors get ONE classified retry): a 500 is now transient;
    // a PERMANENT error (400) keeps the single-attempt path this cause guard exercises.
    const boom = new Error("PROVIDER_ERROR: HTTP 400 bad request");
    let calls = 0;
    const rlm = {
      llmQuery: async () => {
        calls += 1;
        throw boom;
      },
    };
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, h.ladder) as Query;
    const out = q("p", { phase: "reflection.query", leaseMs: 25_000 }).catch((e: unknown) => e);
    await flush();
    const err = (await out) as Error;
    expect(err).toBe(boom);
    expect(calls).toBe(1);
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.reject(err), "lua");
    expect(stageA.cause).toBe("provider");
  });

  it("a truncated body refused at the end reports `truncated`, never `budget`", async () => {
    const h = harnessTimers();
    let calls = 0;
    const rlm = {
      llmQuery: async (_p: string, opts?: Record<string, unknown>) => {
        calls += 1;
        (opts?.onResponse as ((m: { stopReason: string }) => void) | undefined)?.({ stopReason: "length" });
        return "1. [wh";
      },
    };
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, h.ladder) as Query;
    const out = q("p", { phase: "reflection.query", leaseMs: 60_000, rejectTruncated: true }).catch(
      (e: unknown) => e,
    );
    await flush();
    const err = (await out) as NarrativeTruncatedError;
    expect(err).toBeInstanceOf(NarrativeTruncatedError);
    expect(err.firstCause).toBe("truncated");
    const stageA = await generateReflectionStageA(STAGE_INPUT, () => Promise.reject(err), "lua");
    expect(stageA.cause).toBe("truncated");
  });
});
