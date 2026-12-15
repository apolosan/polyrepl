// tests/unit/repl/narrative-abort-on-cap.test.ts
//
// RF-NARR-CAP-01 (fix plan 2026-11-11-A, Passo 7; debug RC2): a per-phase cap that fires
// ABORTS that call's provider request (a per-call AbortController chained to the pool) —
// no ghost request keeps draining the pool — while the shared pool stays alive for the
// other phases.
// RF-NARR-CAP-02 (Passo 10; debug RC5): every rejection is typed (`abortedBy`:
// phase-cap | deadline | pre-start) and reported once through `onReject` with phase,
// remainingMs and elapsedMs, so the journal can attribute it.
//
// Fake clock + fake timers (narrative harness); no real sleeps, no real provider.
import { describe, expect, it } from "vitest";
import { createNarrativeDeadline, NarrativeDeadlineExceededError, } from "../../../src/repl/narrative-deadline.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { makeClock, makeTimers } from "../narrative-harness.js";
function setup(totalMs = 10_000) {
    const clock = makeClock(1_000);
    const timers = makeTimers();
    const rejections = [];
    const deadline = createNarrativeDeadline({
        totalMs,
        now: clock.now,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
        onReject: (r) => rejections.push(r),
    });
    return { clock, timers, deadline, rejections };
}
const tick = async () => {
    for (let i = 0; i < 5; i += 1)
        await Promise.resolve();
};
describe("RF-NARR-CAP-01: the phase cap aborts ITS call, not the pool", () => {
    it("RF-NARR-CAP-01: cap fires -> the call's signal is aborted, the pool signal is not, the next phase still runs", async () => {
        const { clock, timers, deadline } = setup();
        let seen;
        const p = deadline.run("reflection.query", (s) => {
            seen = s;
            return new Promise(() => undefined); // a provider that never answers
        }, 3_000);
        await tick();
        clock.advance(3_000);
        timers.fireMs(3_000);
        await expect(p).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(seen?.aborted).toBe(true);
        expect(deadline.signal.aborted).toBe(false);
        await expect(deadline.run("situation.query", async () => "ok")).resolves.toBe("ok");
    });
    it("RF-NARR-CAP-01: pool expiry aborts every in-flight per-call signal (chained)", async () => {
        const { clock, timers, deadline } = setup();
        const seen = [];
        const a = deadline.run("context.query", (s) => (seen.push(s), new Promise(() => undefined)));
        const b = deadline.run("situation.query", (s) => (seen.push(s), new Promise(() => undefined)), 20_000);
        await tick();
        clock.advance(10_000);
        timers.fireMs(10_000);
        await expect(a).rejects.toMatchObject({ abortedBy: "deadline" });
        await expect(b).rejects.toMatchObject({ abortedBy: "deadline" });
        expect(seen.map((s) => s.aborted)).toEqual([true, true]);
    });
    it("RF-NARR-CAP-01: a call that settled is detached — a later expiry never aborts its signal", async () => {
        const { clock, timers, deadline } = setup();
        let seen;
        await deadline.run("context.query", async (s) => {
            seen = s;
            return "done";
        }, 2_000);
        clock.advance(10_000);
        timers.fireMs(10_000);
        expect(deadline.signal.aborted).toBe(true);
        expect(seen?.aborted).toBe(false);
    });
});
describe("RF-NARR-CAP-02: typed, observable rejections", () => {
    it("RF-NARR-CAP-02: a phase-cap rejection carries phase/abortedBy and reports remaining+elapsed once", async () => {
        const { clock, timers, deadline, rejections } = setup();
        const p = deadline.run("reflection.query", () => new Promise(() => undefined), 3_000);
        await tick();
        clock.advance(3_000);
        timers.fireMs(3_000);
        await expect(p).rejects.toMatchObject({ phase: "reflection.query", abortedBy: "phase-cap" });
        expect(rejections).toEqual([
            // remainingMs is PHASE-relative (RF-NARR-PROFILE-01): the cap expired exactly, so 0.
            { phase: "reflection.query", abortedBy: "phase-cap", remainingMs: 0, elapsedMs: 3_000 },
        ]);
    });
    it("RF-NARR-CAP-02: an expired pool rejects BEFORE the call starts, typed pre-start, fn never invoked", async () => {
        const { clock, deadline, rejections } = setup();
        clock.advance(10_000);
        let invoked = false;
        await expect(deadline.run("stageB", async () => {
            invoked = true;
            return "x";
        })).rejects.toMatchObject({ phase: "stageB", abortedBy: "pre-start" });
        expect(invoked).toBe(false);
        expect(rejections).toEqual([{ phase: "stageB", abortedBy: "pre-start", remainingMs: 0, elapsedMs: 10_000 }]);
    });
    it("RF-NARR-CAP-02: guard() expiry is typed deadline and reported", async () => {
        const { clock, timers, deadline, rejections } = setup(5_000);
        const p = deadline.guard("learner.cli", new Promise(() => undefined));
        clock.advance(5_000);
        timers.fireMs(5_000);
        await expect(p).rejects.toMatchObject({ phase: "learner.cli", abortedBy: "deadline" });
        expect(rejections).toEqual([{ phase: "learner.cli", abortedBy: "deadline", remainingMs: 0, elapsedMs: 5_000 }]);
    });
    it("RF-NARR-CAP-02: a successful or provider-failed call is NOT a deadline rejection (no report)", async () => {
        const { deadline, rejections } = setup();
        await expect(deadline.run("context.query", async () => "ok", 2_000)).resolves.toBe("ok");
        await expect(deadline.run("context.query", async () => Promise.reject(new Error("rpc")))).rejects.toThrow("rpc");
        expect(rejections).toEqual([]);
    });
    it("RF-NARR-CAP-02: a throwing onReject observer never breaks the turn", async () => {
        const clock = makeClock();
        const deadline = createNarrativeDeadline({
            totalMs: 1_000,
            now: clock.now,
            setTimeoutFn: () => null,
            clearTimeoutFn: () => undefined,
            onReject: () => {
                throw new Error("journal down");
            },
        });
        clock.advance(1_000);
        await expect(deadline.run("x", async () => "y")).rejects.toMatchObject({ abortedBy: "pre-start" });
    });
});
describe("RF-NARR-CAP-01: the production query honors the per-call signal", () => {
    it("RF-NARR-CAP-01: aborting the per-call signal aborts the provider request of narrativeQueryFor", async () => {
        const clock = makeClock();
        const deadline = createNarrativeDeadline({ totalMs: 60_000, now: clock.now, setTimeoutFn: () => null, clearTimeoutFn: () => undefined });
        let providerSignal;
        const rlm = {
            llmQuery: (_p, o) => {
                providerSignal = o?.signal;
                return new Promise(() => undefined);
            },
        };
        const query = narrativeQueryFor(rlm, undefined, deadline);
        const perCall = new AbortController();
        void query("prompt", { phase: "reflection.query", signal: perCall.signal }).catch(() => undefined);
        await tick();
        expect(providerSignal?.aborted).toBe(false);
        perCall.abort();
        expect(providerSignal?.aborted).toBe(true);
        expect(deadline.signal.aborted).toBe(false);
    });
});
