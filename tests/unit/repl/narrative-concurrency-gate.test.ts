// tests/unit/repl/narrative-concurrency-gate.test.ts
//
// RF-NARR-GATE-01: at most ONE narrative request per provider is on the wire.
// The gate wait is charged to the calling section's WALL CLOCK (gateWaitMs is
// journalled) and never to the provider's timeout hint; the reflection's call
// has PRIORITY over the situation and the context chain.
import { afterEach, describe, expect, it } from "vitest";
import { narrativeQueryFor, acquireNarrativeGate, resetNarrativeGateForTests } from "../../../src/repl/rlm-wiring.js";
import { makeClock, makeTimers, flush } from "../narrative-harness.js";

const PROSE = "1. [what] What does the script print? A greeting?";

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

afterEach(() => resetNarrativeGateForTests());

describe("RF-NARR-GATE-01: one narrative request per provider on the wire", () => {
  it("a second call to the same provider waits until the first leaves the wire", async () => {
    const h = { clock: makeClock(), timers: makeTimers() };
    const timers = {
      now: h.clock.now,
      setTimeoutFn: h.timers.setTimeoutFn,
      clearTimeoutFn: h.timers.clearTimeoutFn,
    };
    const { attempts, rlm } = makeStallingRlm();
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, timers) as Query;
    const p1 = q("p1", { phase: "situation.query", providerKey: "prov-a" });
    const p2 = q("p2", { phase: "context.query", providerKey: "prov-a" });
    await flush();
    expect(attempts.length).toBe(1); // the second never reached the wire
    h.clock.advance(5);
    attempts[0]!.settle(PROSE);
    expect(await p1).toBe(PROSE);
    await flush();
    expect(attempts.length).toBe(2); // now the second goes out
    expect((attempts[1]!.opts.gateWaitMs as number) ?? 0).toBeGreaterThan(0);
    attempts[1]!.settle(PROSE);
    expect(await p2).toBe(PROSE);
    // The provider hint is NOT extended by the gate wait.
    expect(attempts[1]!.opts.timeoutMs).toBe(10_000);
  });

  it("different providers run in parallel (the gate is per provider key)", async () => {
    const h = { clock: makeClock(), timers: makeTimers() };
    const timers = {
      now: h.clock.now,
      setTimeoutFn: h.timers.setTimeoutFn,
      clearTimeoutFn: h.timers.clearTimeoutFn,
    };
    const { attempts, rlm } = makeStallingRlm();
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, timers) as Query;
    const p1 = q("p1", { phase: "situation.query", providerKey: "prov-a" });
    const p2 = q("p2", { phase: "context.query", providerKey: "prov-b" });
    await flush();
    expect(attempts.length).toBe(2);
    attempts[0]!.settle(PROSE);
    attempts[1]!.settle(PROSE);
    await Promise.all([p1, p2]);
  });

  it("a queued reflection is served BEFORE an older queued situation (priority)", async () => {
    const h = { clock: makeClock(), timers: makeTimers() };
    const timers = {
      now: h.clock.now,
      setTimeoutFn: h.timers.setTimeoutFn,
      clearTimeoutFn: h.timers.clearTimeoutFn,
    };
    const { attempts, rlm } = makeStallingRlm();
    const q = narrativeQueryFor(rlm as never, undefined, undefined, {}, timers) as Query;
    const holding = q("hold", { phase: "context.query", providerKey: "prov-a" });
    const situation = q("sit", { phase: "situation.query", providerKey: "prov-a" });
    const reflection = q("refl", { phase: "reflection.query", providerKey: "prov-a" });
    await flush();
    expect(attempts.length).toBe(1);
    attempts[0]!.settle(PROSE); // release the wire
    await holding;
    await flush();
    // The reflection (priority 0) is dispatched before the older situation (priority 1).
    expect(attempts[1]!.opts.phase).toBe("reflection.query");
    attempts[1]!.settle(PROSE);
    await reflection;
    attempts[2]!.settle(PROSE);
    await situation;
  });

  it("acquireNarrativeGate returns the waited ms and releases the slot", async () => {
    const clock = makeClock();
    const g1 = await acquireNarrativeGate("k", 1, { now: clock.now });
    expect(g1.waitedMs).toBe(0);
    clock.advance(120);
    const g2p = acquireNarrativeGate("k", 1, { now: clock.now });
    let g2: { waitedMs: number; release: () => void } | undefined;
    void g2p.then((v) => {
      g2 = v;
    });
    await flush();
    expect(g2).toBeUndefined();
    g1.release();
    await flush();
    expect(g2).toBeDefined();
    expect(g2!.waitedMs).toBe(120);
    g2!.release();
  });
});
