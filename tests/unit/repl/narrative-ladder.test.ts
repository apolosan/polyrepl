// tests/unit/repl/narrative-ladder.test.ts
//
// RF-NARR-LADDER-02..05: the per-call backoff ladder for narrative sub-LLM calls.
//
// Owner instruction (2026-11-10): 10 s -> 15 s -> 25 s with retry. Rungs 2+ run
// with the reasoning OFF; every rung is subordinate to its phase lease; the
// escalation advances on a TIMED-OUT (aborted) rung and on a reasoning-only
// answer; a provider error (non-abort) does NOT escalate; an expired deadline
// or an aborted caller signal rejects before the next rung starts.
import { describe, expect, it } from "vitest";
import {
  NARRATIVE_RUNG_MS,
  NARRATIVE_RUNG_NO_THINKING,
  narrativeRungMs,
  narrativeRungNoThinking,
} from "../../../src/repl/narrative-budget.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import {
  createNarrativeDeadline,
  NarrativeDeadlineExceededError,
} from "../../../src/repl/narrative-deadline.js";
import { makeClock, makeTimers } from "../narrative-harness.js";

const PROSE = "1. [what] What was done? The greeting printed.";
const REASONING_ONLY =
  "[non-text-fallback]\nWe need answer only Portuguese BR. Need merge. Need produce final context only.";

function abortError(msg = "PROVIDER_ABORTED: sub-LLM request aborted (rung timer)"): Error {
  const e = new Error(msg);
  e.name = "ProviderAbortedError";
  return e;
}

interface Attempt {
  prompt: string;
  opts: Record<string, unknown>;
}

type RlmScript = (attempt: number) => string | Error;

function makeRlm(script: RlmScript): {
  attempts: Attempt[];
  rlm: { llmQuery: (prompt: string, opts?: Record<string, unknown>) => Promise<string> };
} {
  const attempts: Attempt[] = [];
  return {
    attempts,
    rlm: {
      llmQuery: async (prompt: string, opts?: Record<string, unknown>) => {
        const n = attempts.push({ prompt, opts: opts ?? {} });
        const out = script(n);
        if (out instanceof Error) throw out;
        return out;
      },
    },
  };
}

type Query = NonNullable<ReturnType<typeof narrativeQueryFor>>;

describe("RF-NARR-LADDER-02: the rung table", () => {
  it("rungs are 10 s, 15 s, 25 s with reasoning off on rungs 2 and 3", () => {
    expect([...NARRATIVE_RUNG_MS]).toEqual([10_000, 15_000, 25_000]);
    // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): rung 1 is reasoning-off too.
    expect([...NARRATIVE_RUNG_NO_THINKING]).toEqual([true, true, true]);
  });

  it("the rung helpers clamp out-of-range rungs to the table", () => {
    expect(narrativeRungMs(1)).toBe(10_000);
    expect(narrativeRungMs(2)).toBe(15_000);
    expect(narrativeRungMs(3)).toBe(25_000);
    expect(narrativeRungMs(0)).toBe(10_000);
    expect(narrativeRungMs(9)).toBe(25_000);
    expect(narrativeRungNoThinking(1)).toBe(true); // RF-3110 (exception d)
    expect(narrativeRungNoThinking(2)).toBe(true);
    expect(narrativeRungNoThinking(3)).toBe(true);
  });
});

describe("RF-NARR-LADDER-03: escalation", () => {
  it("a timed-out rung 1 escalates to rung 2 with reasoning OFF and the rung-2 timeout", async () => {
    const { attempts, rlm } = makeRlm((n) => (n === 1 ? abortError() : PROSE));
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {}) as Query;
    const out = await query("p", { phase: "reflection.query" });
    expect(out).toBe(PROSE);
    expect(attempts.length).toBe(2);
    expect(attempts[0]!.opts.rung).toBe(1);
    expect(attempts[0]!.opts.timeoutMs).toBe(10_000);
    expect(attempts[1]!.opts.rung).toBe(2);
    expect(attempts[1]!.opts.timeoutMs).toBe(15_000);
    expect(attempts[1]!.opts.noThinking).toBe(true);
    expect(attempts[1]!.opts.thinkingBudgetTokens).toBeUndefined();
  });

  it("timed-out rungs 1 and 2 escalate to rung 3; rung 3 exhaustion rethrows the last error", async () => {
    const { attempts, rlm } = makeRlm((n) => (n < 3 ? abortError() : PROSE));
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {}) as Query;
    expect(await query("p", { phase: "reflection.query" })).toBe(PROSE);
    expect(attempts.length).toBe(3);
    expect(attempts[2]!.opts.rung).toBe(3);
    expect(attempts[2]!.opts.timeoutMs).toBe(25_000);

    const { attempts: a2, rlm: r2 } = makeRlm(() => abortError());
    const q2 = narrativeQueryFor(r2 as never, undefined, undefined, {}) as Query;
    await expect(q2("p", {})).rejects.toThrow(/PROVIDER_ABORTED/);
    expect(a2.length).toBe(3);
  });

  it("a reasoning-only answer consumes the rung; a reasoning-only rung 3 is returned verbatim", async () => {
    const { attempts, rlm } = makeRlm((n) => (n === 1 ? REASONING_ONLY : PROSE));
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {
      thinkingBudgetTokens: 256,
    }) as Query;
    expect(await query("p", { phase: "reflection.query" })).toBe(PROSE);
    expect(attempts.length).toBe(2);
    expect(attempts[1]!.opts.noThinking).toBe(true);

    const { attempts: a2, rlm: r2 } = makeRlm(() => REASONING_ONLY);
    const q2 = narrativeQueryFor(r2 as never, undefined, undefined, {}) as Query;
    expect(await q2("p", {})).toBe(REASONING_ONLY);
    expect(a2.length).toBe(3);
  });

  it("a provider error (non-abort) does NOT escalate", async () => {
    const boom = new Error("HTTP 500 provider exploded");
    const { attempts, rlm } = makeRlm(() => boom);
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {}) as Query;
    await expect(query("p", {})).rejects.toBe(boom);
    // RF-3117 (2026-11-16, exception d: owner-approved I4 — transient provider errors get ONE classified retry): the 500 is retried once,
    // but it never ESCALATES the rung — both attempts are rung 1.
    expect(attempts.map((a) => a.opts.rung)).toEqual([1, 1]);
  });

  it("an expired deadline rejects before any attempt", async () => {
    const clock = makeClock();
    const timers = makeTimers();
    const { attempts, rlm } = makeRlm(() => PROSE);
    const deadline = createNarrativeDeadline({
      totalMs: 1_000,
      now: clock.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    clock.advance(2_000);
    const query = narrativeQueryFor(rlm as never, undefined, deadline, {}) as Query;
    await expect(query("p", { phase: "reflection.query" })).rejects.toBeInstanceOf(
      NarrativeDeadlineExceededError,
    );
    expect(attempts.length).toBe(0);
  });

  it("an aborted caller signal rejects before any attempt", async () => {
    const { attempts, rlm } = makeRlm(() => PROSE);
    const query = narrativeQueryFor(
      rlm as never,
      AbortSignal.abort(),
      undefined,
      {},
    ) as Query;
    await expect(query("p", { phase: "reflection.query" })).rejects.toBeInstanceOf(
      NarrativeDeadlineExceededError,
    );
    expect(attempts.length).toBe(0);
  });
});

describe("RF-NARR-LADDER-04: the phase lease bounds the ladder", () => {
  it("a phase that expires mid-rung refuses further rungs with NARRATIVE_DEADLINE_EXCEEDED", async () => {
    const clock = makeClock();
    const timers = makeTimers();
    const deadline = createNarrativeDeadline({
      totalMs: 60_000,
      now: clock.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    let calls = 0;
    const rlm = {
      llmQuery: (_p: string, _o?: Record<string, unknown>) => {
        calls += 1;
        return new Promise<string>(() => {});
      },
    };
    const query = narrativeQueryFor(rlm as never, undefined, deadline, {}) as Query;
    const wrapped = deadline.run(
      "reflection.query",
      () => query("p", { phase: "reflection.query" }),
      25_000,
    );
    clock.advance(25_000);
    timers.fireMs(25_000);
    await expect(wrapped).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
    expect(calls).toBe(1);
  });
});

describe("RF-NARR-LADDER-05: accounting", () => {
  it("every attempt carries the rung, the phase and the per-rung timeout", async () => {
    const { attempts, rlm } = makeRlm((n) => (n === 1 ? abortError() : PROSE));
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {
      maxTokens: 1536,
    }) as Query;
    await query("p", { phase: "reflection.query" });
    for (const a of attempts) expect(a.opts.phase).toBe("reflection.query");
    expect(attempts[0]!.opts.maxTokens).toBe(1536);
  });

  it("the no-thinking escalation keeps the phase answer-room ceiling, never twice it", async () => {
    const { attempts, rlm } = makeRlm((n) => (n === 1 ? REASONING_ONLY : PROSE));
    const query = narrativeQueryFor(rlm as never, undefined, undefined, {
      maxTokens: 512,
    }) as Query;
    await query("p", {});
    expect(attempts[1]!.opts.noThinking).toBe(true);
    expect(attempts[1]!.opts.maxTokens).toBe(1024);
  });
});
