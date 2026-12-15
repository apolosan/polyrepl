// tests/unit/mcp/host-llm-call-budget.test.ts
//
// RF-HOSTCALL-01..07: the script-side `llm_query` / `rlm_query` host call (Lua,
// Python, JS) is bounded by the D36 aggregate host-call budget WHATEVER the
// provider does with `timeoutMs`. The budget used to be a provider hint only, so a
// provider that ignores its timeout (10 000 ms requested, up to 39 276 ms observed)
// could hold a turn far past the 60 s ceiling (turn walls of 494-924 s recorded).
import { describe, expect, it } from "vitest";
import { runHostLlmCall } from "../../../src/tools/host-llm-call.js";
import { HOST_CALL_CEILING_MS, hostCallBudgetMs } from "../../../src/repl/narrative-deadline.js";
function fakeClock(startMs) {
    let t = startMs;
    let seq = 0;
    const timers = [];
    return {
        now: () => t,
        advance: (ms) => {
            t += ms;
        },
        setTimeoutFn: (fn, ms) => {
            const timer = { id: ++seq, fn, ms, cleared: false };
            timers.push(timer);
            return timer.id;
        },
        clearTimeoutFn: (handle) => {
            const timer = timers.find((x) => x.id === handle);
            if (timer)
                timer.cleared = true;
        },
        /** Fire every armed, uncleared timer (the budget elapsed). */
        fireAll: () => {
            for (const timer of timers)
                if (!timer.cleared)
                    timer.fn();
        },
        timers,
    };
}
/** A provider that IGNORES `timeoutMs` but honours its abort signal (the observed one). */
function ignoresTimeoutHonoursSignal(seen) {
    return {
        llmQuery: (prompt, opts = {}) => {
            seen.push({ prompt, opts });
            return new Promise((_, reject) => {
                opts.signal?.addEventListener("abort", () => reject(new Error("PROVIDER_ABORTED: aborted")), { once: true });
            });
        },
    };
}
/** A provider that ignores BOTH its timeout and its abort signal (never settles). */
function ignoresEverything(seen) {
    return {
        llmQuery: (prompt, opts = {}) => {
            seen.push({ prompt, opts });
            return new Promise(() => {
                /* never settles */
            });
        },
    };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
describe("RF-HOSTCALL-01: a provider that ignores timeoutMs is cut at the remaining host-call budget", () => {
    it("RF-HOSTCALL-01: the call rejects with the host-call budget error and the abort reaches the provider", async () => {
        const clock = fakeClock(20_000);
        const seen = [];
        const call = runHostLlmCall(ignoresTimeoutHonoursSignal(seen), "summarize", {
            turnEntryMs: 0,
            now: clock.now,
            setTimeoutFn: clock.setTimeoutFn,
            clearTimeoutFn: clock.clearTimeoutFn,
        });
        const outcome = call.then(() => "resolved", (err) => (err instanceof Error ? err.message : String(err)));
        await flush();
        const budget = HOST_CALL_CEILING_MS - 20_000;
        expect(seen).toHaveLength(1);
        expect(seen[0].opts.timeoutMs).toBe(budget);
        expect(clock.timers.map((x) => x.ms)).toEqual([budget]);
        clock.fireAll();
        const message = await outcome;
        expect(message).toMatch(/^HOST_CALL llm_query exceeded the aggregate host-call budget/);
        expect(message).toContain(`${budget} ms`);
        expect(seen[0].opts.signal?.aborted).toBe(true);
    });
});
describe("RF-HOSTCALL-02: a provider that ignores its timeout AND its signal still cannot hold the turn", () => {
    it("RF-HOSTCALL-02: the host call settles at the budget even when the provider never settles", async () => {
        const clock = fakeClock(1_000);
        const seen = [];
        const call = runHostLlmCall(ignoresEverything(seen), "q", {
            turnEntryMs: 0,
            now: clock.now,
            setTimeoutFn: clock.setTimeoutFn,
            clearTimeoutFn: clock.clearTimeoutFn,
        });
        await flush();
        clock.fireAll();
        await expect(call).rejects.toThrow(/aggregate host-call budget/);
        expect(seen[0].opts.signal?.aborted).toBe(true);
    });
});
describe("RF-HOSTCALL-03: an answer inside the budget is returned untouched", () => {
    it("RF-HOSTCALL-03: the text is returned verbatim, the timer is cleared and nothing is aborted", async () => {
        const clock = fakeClock(5_000);
        const seen = [];
        const rlm = {
            llmQuery: async (prompt, opts = {}) => {
                seen.push({ prompt, opts });
                return "  answer with spaces \n";
            },
        };
        const text = await runHostLlmCall(rlm, "p", {
            turnEntryMs: 0,
            now: clock.now,
            setTimeoutFn: clock.setTimeoutFn,
            clearTimeoutFn: clock.clearTimeoutFn,
        });
        expect(text).toBe("  answer with spaces \n");
        expect(clock.timers).toHaveLength(1);
        expect(clock.timers[0].cleared).toBe(true);
        expect(seen[0].opts.signal?.aborted).toBe(false);
        // A late timer callback after settlement must not turn the answer into an error.
        clock.timers[0].fn();
        expect(seen[0].opts.signal?.aborted).toBe(false);
    });
});
describe("RF-HOSTCALL-04: an exhausted aggregate budget rejects before any provider call", () => {
    for (const elapsed of [HOST_CALL_CEILING_MS, HOST_CALL_CEILING_MS + 1, 494_000]) {
        it(`RF-HOSTCALL-04: elapsed ${elapsed} ms -> the existing exhaustion error, zero provider calls, no timer`, async () => {
            const clock = fakeClock(elapsed);
            const seen = [];
            await expect(runHostLlmCall(ignoresEverything(seen), "q", {
                turnEntryMs: 0,
                now: clock.now,
                setTimeoutFn: clock.setTimeoutFn,
                clearTimeoutFn: clock.clearTimeoutFn,
            })).rejects.toThrow("HOST_CALL llm_query budget exhausted for this turn (aggregate host-call budget spent)");
            expect(seen).toHaveLength(0);
            expect(clock.timers).toHaveLength(0);
        });
    }
});
describe("RF-HOSTCALL-05: the caller's turn signal still cancels the call", () => {
    it("RF-HOSTCALL-05: a turn abort reaches the provider and its own error propagates (not relabelled as budget)", async () => {
        const clock = fakeClock(0);
        const seen = [];
        const turn = new AbortController();
        const call = runHostLlmCall(ignoresTimeoutHonoursSignal(seen), "q", {
            turnEntryMs: 0,
            signal: turn.signal,
            now: clock.now,
            setTimeoutFn: clock.setTimeoutFn,
            clearTimeoutFn: clock.clearTimeoutFn,
        });
        await flush();
        turn.abort();
        await expect(call).rejects.toThrow("PROVIDER_ABORTED: aborted");
        expect(seen[0].opts.signal?.aborted).toBe(true);
        expect(clock.timers[0].cleared).toBe(true);
    });
    it("RF-HOSTCALL-05: an already-aborted turn signal never reaches the provider", async () => {
        const clock = fakeClock(0);
        const seen = [];
        const turn = new AbortController();
        turn.abort();
        await expect(runHostLlmCall(ignoresEverything(seen), "q", {
            turnEntryMs: 0,
            signal: turn.signal,
            now: clock.now,
            setTimeoutFn: clock.setTimeoutFn,
            clearTimeoutFn: clock.clearTimeoutFn,
        })).rejects.toThrow(/aborted/i);
        expect(seen).toHaveLength(0);
    });
});
describe("RF-HOSTCALL-06: a provider failure inside the budget keeps its own cause", () => {
    for (const failure of [
        new Error("PROVIDER_ERROR: sub-LLM provider request failed (stopReason=error): 429 too many requests"),
        new Error("PROVIDER_ERROR: sub-LLM provider request failed (stopReason=error): model not found"),
    ]) {
        it(`RF-HOSTCALL-06: "${failure.message.slice(-24)}" propagates verbatim and the timer is cleared`, async () => {
            const clock = fakeClock(0);
            const rlm = { llmQuery: async () => Promise.reject(failure) };
            await expect(runHostLlmCall(rlm, "q", {
                turnEntryMs: 0,
                now: clock.now,
                setTimeoutFn: clock.setTimeoutFn,
                clearTimeoutFn: clock.clearTimeoutFn,
            })).rejects.toBe(failure);
            expect(clock.timers[0].cleared).toBe(true);
        });
    }
});
describe("RF-HOSTCALL-07: the hint and the enforced bound are the same remaining budget", () => {
    for (const elapsed of [0, 1, 12_345, 30_000, HOST_CALL_CEILING_MS - 1]) {
        it(`RF-HOSTCALL-07: elapsed ${elapsed} ms -> timeoutMs hint == armed timer == hostCallBudgetMs(elapsed)`, async () => {
            const clock = fakeClock(100_000 + elapsed);
            const seen = [];
            void runHostLlmCall(ignoresEverything(seen), "q", {
                turnEntryMs: 100_000,
                now: clock.now,
                setTimeoutFn: clock.setTimeoutFn,
                clearTimeoutFn: clock.clearTimeoutFn,
            }).catch(() => undefined);
            await flush();
            const expected = hostCallBudgetMs(elapsed);
            expect(seen[0].opts.timeoutMs).toBe(expected);
            expect(clock.timers.map((x) => x.ms)).toEqual([expected]);
            clock.fireAll();
        });
    }
});
