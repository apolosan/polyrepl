// RF-NARR-DEADLINE / D26 / D27 / D31: shared non-resetting narrative deadline
import { describe, expect, it } from "vitest";
import { NARRATIVE_TOTAL_DEFAULT_MS, NARRATIVE_TOTAL_MIN_MS, NARRATIVE_TOTAL_MAX_MS, narrativeTotalMs, NarrativeDeadlineExceededError, createNarrativeDeadline, } from "../../src/repl/narrative-deadline.js";
import { narrativeTimeoutMs, NARRATIVE_TIMEOUT_DEFAULT_MS, NARRATIVE_TIMEOUT_MIN_MS, NARRATIVE_TIMEOUT_MAX_MS } from "../../src/repl/rlm-wiring.js";
function makeClock() {
    const c = { t: 0 };
    return { now: () => c.t, advance: (ms) => { c.t += ms; } };
}
function makeTimers() {
    const pending = [];
    const setTimeoutFn = (fn, ms) => {
        const h = { fn, ms, cleared: false };
        pending.push(h);
        return h;
    };
    const clearTimeoutFn = (h) => {
        h.cleared = true;
    };
    return { setTimeoutFn, clearTimeoutFn, pending };
}
describe("narrativeTotalMs clamp table", () => {
    it("absent -> default", () => expect(narrativeTotalMs({})).toBe(NARRATIVE_TOTAL_DEFAULT_MS));
    it("junk -> default", () => expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "not-a-number" })).toBe(NARRATIVE_TOTAL_DEFAULT_MS));
    it("empty -> default", () => expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "   " })).toBe(NARRATIVE_TOTAL_DEFAULT_MS));
    it("below min -> min", () => expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "500" })).toBe(NARRATIVE_TOTAL_MIN_MS));
    it("above max -> max", () => expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "999999" })).toBe(NARRATIVE_TOTAL_MAX_MS));
    it("valid", () => expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "5000" })).toBe(5000));
});
describe("NarrativeDeadline remaining/expired", () => {
    it("remainingMs decreases and clamps at 0; expired() flips", () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        expect(d.remainingMs()).toBe(100);
        clock.advance(30);
        expect(d.remainingMs()).toBe(70);
        expect(d.expired()).toBe(false);
        clock.advance(70);
        expect(d.remainingMs()).toBe(0);
        expect(d.expired()).toBe(true);
    });
    it("signal aborts on expiry", () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        clock.advance(100);
        expect(d.expired()).toBe(true);
        expect(d.signal.aborted).toBe(true);
    });
});
describe("NarrativeDeadline.run", () => {
    it("resolves inside the budget", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        const p = d.run("phase", async () => "ok");
        await expect(p).resolves.toBe("ok");
    });
    it("rejects with NarrativeDeadlineExceededError when already expired", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        clock.advance(100);
        await expect(d.run("phase", async () => "late")).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
    });
    it("rejects when cap timer fires and discards late resolution", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        let resolveInner;
        const inner = new Promise((r) => { resolveInner = r; });
        const p = d.run("phase", () => inner);
        // fire the per-call cap timer
        const capTimer = timers.pending.find((t) => !t.cleared);
        capTimer.fn();
        await expect(p).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        // late resolution must be discarded and must not surface as success/unhandled rejection
        resolveInner("late-value");
        await new Promise((r) => setTimeout(r, 0));
    });
    it("late rejection does not surface as unhandled rejection", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        let rejectInner;
        const inner = new Promise((_r, rej) => { rejectInner = rej; });
        const p = d.run("phase", () => inner);
        const capTimer = timers.pending.find((t) => !t.cleared);
        capTimer.fn();
        await expect(p).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        rejectInner(new Error("late-err"));
        await new Promise((r) => setTimeout(r, 0));
    });
    it("two runs share one non-resetting budget", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        clock.advance(60);
        const p1 = d.run("a", async () => "a");
        await expect(p1).resolves.toBe("a");
        clock.advance(30);
        const p2 = d.run("b", async () => "b");
        await expect(p2).resolves.toBe("b");
        clock.advance(10);
        await expect(d.run("c", async () => "c")).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
    });
    it("aborted signal fires on expiry during run", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        let seenAborted = false;
        const p = d.run("phase", async (sig) => {
            // simulate work that checks abort
            await new Promise((r) => setTimeout(r, 0));
            seenAborted = sig.aborted;
            return "done";
        });
        // expire
        clock.advance(100);
        // trigger total timer
        const totalTimer = timers.pending.find((t) => t.ms === 100 && !t.cleared);
        if (totalTimer)
            totalTimer.fn();
        try {
            await p;
        }
        catch { /* expected */ }
        // either aborted observed or rejected
        expect(d.signal.aborted).toBe(true);
    });
});
describe("NarrativeDeadline.guard", () => {
    it("discards late result", async () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        let resolveInner;
        const inner = new Promise((r) => { resolveInner = r; });
        const p = d.guard("phase", inner);
        const capTimer = timers.pending.find((t) => !t.cleared);
        capTimer.fn();
        await expect(p).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        resolveInner("late-value");
        await new Promise((r) => setTimeout(r, 0));
    });
});
describe("narrativeTimeoutMs per-call clamp", () => {
    it("default 20000", () => expect(narrativeTimeoutMs({})).toBe(NARRATIVE_TIMEOUT_DEFAULT_MS));
    it("junk -> default", () => expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "not-a-number" })).toBe(NARRATIVE_TIMEOUT_DEFAULT_MS));
    it("clamp min", () => expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "10" })).toBe(NARRATIVE_TIMEOUT_MIN_MS));
    it("clamp max", () => expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "999999" })).toBe(NARRATIVE_TIMEOUT_MAX_MS));
    it("valid", () => expect(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "5000" })).toBe(5000));
});
describe("per-call timeout never exceeds deadline remaining", () => {
    it("min of per-call and remaining", () => {
        const clock = makeClock();
        const timers = makeTimers();
        const d = createNarrativeDeadline({ totalMs: 100, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        clock.advance(60);
        expect(Math.min(narrativeTimeoutMs({ POLYREPL_RLM_TIMEOUT_MS: "5000" }), d.remainingMs())).toBe(40);
    });
});
import { narrativeEffectiveBudgetMs, hostCallBudgetMs, HOST_CALL_CEILING_MS } from "../../src/repl/narrative-deadline.js";
describe("narrativeEffectiveBudgetMs (D33)", () => {
    it("configured 12000 elapsed 0 -> 12000", () => expect(narrativeEffectiveBudgetMs(12000, 0)).toBe(12000));
    it("elapsed 2000 -> 12000", () => expect(narrativeEffectiveBudgetMs(12000, 2000)).toBe(12000));
    it("elapsed 2600 -> 12000 (60000 - 2600 - 500 = 57900, min(12000, 57900) = 12000)", () => expect(narrativeEffectiveBudgetMs(12000, 2600)).toBe(12000));
    it("elapsed 3000 -> 12000", () => expect(narrativeEffectiveBudgetMs(12000, 3000)).toBe(12000));
    it("elapsed 14500 -> 12000", () => expect(narrativeEffectiveBudgetMs(12000, 14500)).toBe(12000));
    it("elapsed 59500 -> 0 (60000 - 59500 - 500)", () => expect(narrativeEffectiveBudgetMs(12000, 59500)).toBe(0));
    it("elapsed 60000 -> 0", () => expect(narrativeEffectiveBudgetMs(12000, 60000)).toBe(0));
    it("negative elapsed -> configured", () => expect(narrativeEffectiveBudgetMs(12000, -100)).toBe(12000));
    it("never more than configured and never negative", () => {
        for (const e of [-5, 0, 100, 5000, 14999, 15000]) {
            const v = narrativeEffectiveBudgetMs(7000, e);
            expect(v).toBeLessThanOrEqual(7000);
            expect(v).toBeGreaterThanOrEqual(0);
        }
    });
});
describe("hostCallBudgetMs (D36)", () => {
    it("elapsed 0 -> the host-call ceiling", () => expect(hostCallBudgetMs(0)).toBe(HOST_CALL_CEILING_MS));
    it("elapsed at the ceiling -> 0", () => expect(hostCallBudgetMs(HOST_CALL_CEILING_MS)).toBe(0));
    it("elapsed 99000 -> 0", () => expect(hostCallBudgetMs(99000)).toBe(0));
    it("negative elapsed -> the host-call ceiling", () => expect(hostCallBudgetMs(-5)).toBe(HOST_CALL_CEILING_MS));
});
describe("NarrativeDeadline totalMs 0 rejects immediately", () => {
    it("run() rejects without calling fn", async () => {
        const clock = { t: 0, now: () => clock.t };
        const timers = { setTimeoutFn: (_fn, _ms) => ({}), clearTimeoutFn: (_h) => { } };
        const d = createNarrativeDeadline({ totalMs: 0, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        let called = false;
        await expect(d.run("phase", async () => { called = true; return "x"; })).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(called).toBe(false);
    });
});
describe("NarrativeDeadline as host-call budget", () => {
    it("second run after exhaustion rejects immediately", async () => {
        const clock = { t: 0, now: () => clock.t };
        const timers = { setTimeoutFn: (fn, _ms) => { return { fn }; }, clearTimeoutFn: (_h) => { } };
        const d = createNarrativeDeadline({ totalMs: hostCallBudgetMs(0), now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn });
        const p1 = d.run("a", async () => "a");
        await expect(p1).resolves.toBe("a");
        // exhaust by advancing the clock past the host-call ceiling
        clock.t = HOST_CALL_CEILING_MS;
        await expect(d.run("b", async () => "b")).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
    });
});
