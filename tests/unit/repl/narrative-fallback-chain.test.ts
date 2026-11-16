// tests/unit/repl/narrative-fallback-chain.test.ts
//
// I5 / I11 / I6 of docs/5W2H_SUBSECTION_OPTIMIZATION.html (owner decision 2026-11-16: the fallback
// models come from the models the pi agent already has configured, ALWAYS as fallback, cheapest first —
// free first — with no polyrepl configuration):
//   RF-3119  the fallback chain is ranked from modelRegistry.getAvailable(): authenticated text models
//            other than the primary, free first, then ascending price, unknown price last, at most 3;
//   RF-3120  the per-model latency profile (process lifetime) yields percentiles once it has samples;
//   RF-3121  a hedged request starts the first fallback when the primary is still running at its p75
//            (or half the lease), the first VALID answer wins and the loser is aborted; hedges are
//            capped at 15% of narrative calls (D4).
import { afterEach, describe, expect, it } from "vitest";
import {
  NARRATIVE_FALLBACK_MAX,
  buildNarrativeModelChain,
  rankFallbackModels,
} from "../../../src/repl/narrative-chain.js";
import {
  narrativeLatencyPercentile,
  recordNarrativeAttempt,
  resetNarrativeProfileForTests,
} from "../../../src/repl/narrative-profile.js";
import { narrativeQueryFor, resetNarrativeHedgeForTests } from "../../../src/repl/rlm-wiring.js";
import { ProviderResponseError } from "../../../src/rlm/backend.js";

const m = (provider: string, id: string, cost?: [number, number], extra: Record<string, unknown> = {}) => ({
  provider, id, api: "openai-completions", input: ["text"], reasoning: false,
  ...(cost ? { cost: { input: cost[0], output: cost[1], cacheRead: 0, cacheWrite: 0 } } : {}),
  ...extra,
});
const PRIMARY = m("acme", "primary", [3, 15]);

afterEach(() => {
  resetNarrativeProfileForTests();
  resetNarrativeHedgeForTests();
});

describe("RF-3119 cheapest-first fallback ranking", () => {
  const available = [
    PRIMARY,
    m("acme", "pricey", [10, 30]),
    m("open", "free-b", [0, 0]),
    m("acme", "cheap", [0.1, 0.4]),
    m("open", "free-a", [0, 0]),
    m("mystery", "no-price"),
    m("acme", "vision-only", [0, 0], { input: ["image"] }),
    m("locked", "no-auth", [0, 0]),
  ];
  const auth = (x: { provider: string }) => x.provider !== "locked";

  it("RF-3119: free models first (stable by key), then ascending price, unknown price last, primary/non-text/unauthenticated excluded", () => {
    const ranked = rankFallbackModels(available, PRIMARY, auth, 10).map((x) => `${x.provider}/${x.id}`);
    expect(ranked).toEqual(["open/free-a", "open/free-b", "acme/cheap", "acme/pricey", "mystery/no-price"]);
  });

  it("RF-3119: the chain is capped (default NARRATIVE_FALLBACK_MAX = 3)", () => {
    expect(NARRATIVE_FALLBACK_MAX).toBe(3);
    expect(rankFallbackModels(available, PRIMARY, auth)).toHaveLength(3);
  });

  it("RF-3119: a model measured as failing ranks behind an equally priced healthy one", () => {
    for (let i = 0; i < 6; i++) recordNarrativeAttempt("open/free-a", { ms: 900, ok: false });
    for (let i = 0; i < 6; i++) recordNarrativeAttempt("open/free-b", { ms: 900, ok: true });
    expect(rankFallbackModels(available, PRIMARY, auth, 2).map((x) => x.id)).toEqual(["free-b", "free-a"]);
  });

  it("RF-3119: no registry, no getAvailable or a throwing registry yields an empty chain (never breaks the turn)", () => {
    expect(buildNarrativeModelChain({ model: PRIMARY }, "/tmp")).toEqual([]);
    expect(buildNarrativeModelChain({ model: PRIMARY, modelRegistry: { complete: async () => ({}) } }, "/tmp")).toEqual([]);
    const throwing = { complete: async () => ({}), getAvailable: () => { throw new Error("refresh failed"); } };
    expect(buildNarrativeModelChain({ model: PRIMARY, modelRegistry: throwing }, "/tmp")).toEqual([]);
  });

  it("RF-3119: each chain entry queries ITS OWN model through the host registry", async () => {
    const asked: string[] = [];
    const registry = {
      getAvailable: () => available,
      hasConfiguredAuth: auth,
      complete: async (model: { id: string }) => {
        asked.push(model.id);
        return { role: "assistant", content: [{ type: "text", text: `from ${model.id}` }], stopReason: "stop", usage: {} };
      },
    };
    const chain = buildNarrativeModelChain({ model: PRIMARY, modelRegistry: registry }, "/tmp/polyrepl-chain-test");
    expect(chain.map((e) => e.model)).toEqual(["open/free-a", "open/free-b", "acme/cheap"]);
    expect(await chain[1]!.llmQuery("p", { useTools: false })).toBe("from free-b");
    expect(asked).toEqual(["free-b"]);
  });
});

describe("RF-3120 latency profile", () => {
  it("RF-3120: fewer than 5 samples gives no percentile; then nearest-rank percentiles per model", () => {
    for (const ms of [100, 200, 300, 400]) recordNarrativeAttempt("k", { ms, ok: true });
    expect(narrativeLatencyPercentile("k", 0.75)).toBeUndefined();
    recordNarrativeAttempt("k", { ms: 500, ok: true });
    expect(narrativeLatencyPercentile("k", 0.75)).toBe(400);
    expect(narrativeLatencyPercentile("k", 0.95)).toBe(500);
    expect(narrativeLatencyPercentile("other", 0.75)).toBeUndefined();
  });

  it("RF-3120: the profile keeps only the most recent 50 samples", () => {
    for (let i = 0; i < 50; i++) recordNarrativeAttempt("k", { ms: 10_000, ok: true });
    for (let i = 0; i < 50; i++) recordNarrativeAttempt("k", { ms: 100, ok: true });
    expect(narrativeLatencyPercentile("k", 0.95)).toBe(100);
  });
});

// ---- RF-3121 hedging -------------------------------------------------------------------------
function controllableTimers() {
  let t = 0;
  const pending: Array<{ at: number; fn: () => void; done: boolean }> = [];
  return {
    advance: (ms: number) => {
      t += ms;
      for (const p of pending) if (!p.done && p.at <= t) { p.done = true; p.fn(); }
    },
    timers: {
      now: () => t,
      setTimeoutFn: (fn: () => void, ms: number) => { const h = { at: t + ms, fn, done: false }; pending.push(h); return h; },
      clearTimeoutFn: (h: unknown) => { (h as { done: boolean }).done = true; },
    },
  };
}
function deferredRlm() {
  const calls: Array<{ signal?: AbortSignal; resolve: (v: string) => void; reject: (e: unknown) => void }> = [];
  return {
    calls,
    llmQuery: (_p: string, o?: Record<string, unknown>) =>
      new Promise<string>((resolve, reject) => calls.push({ signal: o?.signal as AbortSignal | undefined, resolve, reject })),
  };
}
const tick = () => new Promise((r) => setImmediate(r));

describe("RF-3121 hedged request", () => {
  it("RF-3121: a primary still running at half the lease starts the fallback; the fallback's answer wins and the primary is aborted", async () => {
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const backup = deferredRlm();
    const callOpts: Record<string, unknown> = {
      phase: "reflection.query", leaseMs: 20_000,
      modelChain: [{ model: "open/free-a", llmQuery: backup.llmQuery }],
    };
    const out = narrativeQueryFor(primary as never, undefined, undefined, {}, timers)!("p", callOpts as never);
    await tick();
    expect(backup.calls).toHaveLength(0);
    advance(10_000);
    await tick();
    expect(backup.calls).toHaveLength(1);
    backup.calls[0]!.resolve("1. [what] From the fallback?");
    expect(await out).toBe("1. [what] From the fallback?");
    expect(primary.calls[0]!.signal?.aborted).toBe(true);
    expect((callOpts.modelTrace as { model?: string } | undefined)?.model).toBe("open/free-a");
  });

  it("RF-3121: a primary that answers before the hedge delay never starts the fallback", async () => {
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const backup = deferredRlm();
    const out = narrativeQueryFor(primary as never, undefined, undefined, {}, timers)!("p", {
      leaseMs: 20_000, modelChain: [{ model: "b", llmQuery: backup.llmQuery }],
    } as never);
    await tick();
    primary.calls[0]!.resolve("primary prose");
    expect(await out).toBe("primary prose");
    advance(30_000);
    await tick();
    expect(backup.calls).toHaveLength(0);
  });

  it("RF-3121: the primary's answer still wins when the fallback fails first", async () => {
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const backup = deferredRlm();
    const out = narrativeQueryFor(primary as never, undefined, undefined, {}, timers)!("p", {
      leaseMs: 20_000, modelChain: [{ model: "b", llmQuery: backup.llmQuery }],
    } as never);
    await tick();
    advance(10_000);
    await tick();
    backup.calls[0]!.reject(new ProviderResponseError("error", "401 Unauthorized"));
    await tick();
    primary.calls[0]!.resolve("late primary prose");
    expect(await out).toBe("late primary prose");
  });

  it("RF-3121: the hedge delay is the primary's measured p75 once the profile has samples", async () => {
    for (const ms of [1_000, 2_000, 3_000, 4_000, 5_000]) recordNarrativeAttempt("acme/primary", { ms, ok: true });
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const backup = deferredRlm();
    void narrativeQueryFor(primary as never, undefined, undefined, { model: "acme/primary" } as never, timers)!("p", {
      leaseMs: 20_000, modelChain: [{ model: "b", llmQuery: backup.llmQuery }],
    } as never);
    await tick();
    advance(3_999);
    await tick();
    expect(backup.calls).toHaveLength(0);
    advance(1);
    await tick();
    expect(backup.calls).toHaveLength(1);
  });

  it("RF-3121: a fast model's tiny p75 never hedges sooner than 1 s", async () => {
    for (let i = 0; i < 5; i++) recordNarrativeAttempt("fast/model", { ms: 5, ok: true });
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const backup = deferredRlm();
    void narrativeQueryFor(primary as never, undefined, undefined, { model: "fast/model" } as never, timers)!("p", {
      leaseMs: 20_000, modelChain: [{ model: "b", llmQuery: backup.llmQuery }],
    } as never);
    await tick();
    advance(999);
    await tick();
    expect(backup.calls).toHaveLength(0);
    advance(1);
    await tick();
    expect(backup.calls).toHaveLength(1);
  });

  it("RF-3121 / D4: hedges are capped — the next call in a small window does not hedge", async () => {
    const run = async () => {
      const { timers, advance } = controllableTimers();
      const primary = deferredRlm();
      const backup = deferredRlm();
      const out = narrativeQueryFor(primary as never, undefined, undefined, {}, timers)!("p", {
        leaseMs: 20_000, modelChain: [{ model: "b", llmQuery: backup.llmQuery }],
      } as never);
      await tick();
      advance(10_000);
      await tick();
      const hedged = backup.calls.length === 1;
      primary.calls[0]!.resolve("x");
      await out.catch(() => undefined);
      return hedged;
    };
    expect(await run()).toBe(true);
    expect(await run()).toBe(false);
  });

  it("RF-NARR-LADDER-03 (regression): without a chain nothing is hedged and the primary is awaited", async () => {
    const { timers, advance } = controllableTimers();
    const primary = deferredRlm();
    const out = narrativeQueryFor(primary as never, undefined, undefined, {}, timers)!("p", { leaseMs: 20_000 });
    await tick();
    advance(15_000);
    await tick();
    primary.calls[0]!.resolve("only primary");
    expect(await out).toBe("only primary");
    expect(primary.calls).toHaveLength(1);
  });
});
