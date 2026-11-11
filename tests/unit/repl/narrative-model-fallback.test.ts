// tests/unit/repl/narrative-model-fallback.test.ts
//
// RF-NARR-MODEL-01: the narrative ladder can fall back to a backup MODEL, not
// only escalate rungs inside one model. The caller supplies a `modelChain`;
// the ladder restarts FRESH rungs on the next entry after the current one is
// exhausted (abort exhaustion, pre-start refusal, truncation) and NEVER
// restarts on a deadline that is already dead, a caller abort, or a
// successful/reasoning-only answer (those return or throw directly). The
// answering entry's model is stamped on the per-call options (`modelTrace`)
// so the journal can attribute the section to the model that produced it (M2).
import { describe, expect, it } from "vitest";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { makeClock, makeTimers, flush } from "../narrative-harness.js";

const PROSE = "1. [what] The agent printed a greeting. [score:+7]";
const REASONING_ONLY = "[non-text-fallback]\nWe need answer only. Need produce final analysis.";
const ABORT = Object.assign(new Error("PROVIDER_ABORTED: provider ignored the rung hint"), {
  name: "ProviderAbortedError",
});

type Query = NonNullable<ReturnType<typeof narrativeQueryFor>>;

interface Attempt {
  model: unknown;
  rung: unknown;
}

interface Entry {
  attempts: Attempt[];
  llmQuery: (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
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

/** One ladder participant (the primary rlm or a labeled backup model). */
function entry(script: () => Promise<string>, markTruncated = false): Entry {
  const attempts: Attempt[] = [];
  return {
    attempts,
    llmQuery: (_prompt: string, opts?: Record<string, unknown>) => {
      const o = opts ?? {};
      attempts.push({ model: o.model, rung: o.rung });
      (o.onResponse as ((m: { stopReason?: string }) => void) | undefined)?.({
        stopReason: markTruncated ? "length" : "stop",
      });
      return script();
    },
  };
}

describe("RF-NARR-MODEL-01: the ladder falls back across models, not only rungs", () => {
  it("exhausting the primary restarts FRESH rungs on the next model in the chain", async () => {
    const h = harnessTimers();
    const primary = entry(() => Promise.reject(ABORT));
    const backup1 = entry(() => Promise.reject(ABORT));
    const backup2 = entry(() => Promise.resolve(PROSE));
    const q = narrativeQueryFor(primary as never, undefined, undefined, {}, h.ladder) as Query;
    const callOpts: Record<string, unknown> = {
      phase: "reflection.query",
      leaseMs: 90_000,
      modelChain: [
        { model: "m-1", llmQuery: backup1.llmQuery },
        { model: "m-2", llmQuery: backup2.llmQuery },
      ],
    };
    await flush();
    const answer = await q("p", callOpts as never).catch((e: unknown) => e);
    expect(answer).toBe(PROSE);
    // The primary paid its three rungs (no model stamp); m-1 restarted at
    // rung 1 (fresh, not continuing) and paid three; m-2 answered on rung 1.
    expect(primary.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
    expect(primary.attempts.every((a) => a.model === undefined)).toBe(true);
    expect(backup1.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
    expect(backup1.attempts.every((a) => a.model === "m-1")).toBe(true);
    expect(backup2.attempts.map((a) => a.rung)).toEqual([1]);
    expect(backup2.attempts.every((a) => a.model === "m-2")).toBe(true);
    // M2: the caller learns WHICH model answered and on which rung.
    expect(callOpts.modelTrace).toEqual({ model: "m-2", rung: 1 });
  });

  it("a truncated primary restarts the chain on the next model", async () => {
    const h = harnessTimers();
    const primary = entry(() => Promise.resolve("1. [wh"), true);
    const backup = entry(() => Promise.resolve(PROSE));
    const q = narrativeQueryFor(primary as never, undefined, undefined, {}, h.ladder) as Query;
    const callOpts: Record<string, unknown> = {
      phase: "reflection.query",
      leaseMs: 90_000,
      rejectTruncated: true,
      modelChain: [{ model: "m-2", llmQuery: backup.llmQuery }],
    };
    await flush();
    const answer = await q("p", callOpts as never).catch((e: unknown) => e);
    expect(answer).toBe(PROSE);
    expect(primary.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
    expect(backup.attempts.map((a) => a.rung)).toEqual([1]);
    expect(callOpts.modelTrace).toEqual({ model: "m-2", rung: 1 });
  });

  it("a reasoning-only answer on a chain entry's last rung is returned verbatim (no restart)", async () => {
    const h = harnessTimers();
    const primary = entry(() => Promise.reject(ABORT));
    const backup = entry(() => Promise.resolve(REASONING_ONLY));
    const q = narrativeQueryFor(primary as never, undefined, undefined, {}, h.ladder) as Query;
    const callOpts: Record<string, unknown> = {
      phase: "reflection.query",
      leaseMs: 90_000,
      modelChain: [{ model: "m-1", llmQuery: backup.llmQuery }],
    };
    await flush();
    const answer = await q("p", callOpts as never).catch((e: unknown) => e);
    expect(answer).toBe(REASONING_ONLY);
    expect(backup.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
    expect(callOpts.modelTrace).toEqual({ model: "m-1", rung: 3 });
  });

  it("without a chain the ladder behaves exactly as before (primary only, no model stamp)", async () => {
    const h = harnessTimers();
    const primary = entry(() => Promise.reject(ABORT));
    const q = narrativeQueryFor(primary as never, undefined, undefined, {}, h.ladder) as Query;
    const callOpts: Record<string, unknown> = { phase: "reflection.query", leaseMs: 90_000 };
    await flush();
    const out = await q("p", callOpts as never).catch((e: unknown) => e);
    expect(out).toBe(ABORT);
    expect(primary.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
    expect(primary.attempts.every((a) => a.model === undefined)).toBe(true);
    expect(callOpts.modelTrace).toBeUndefined();
  });
});
