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
function entry(script, markTruncated = false) {
    const attempts = [];
    return {
        attempts,
        llmQuery: (_prompt, opts) => {
            const o = opts ?? {};
            attempts.push({ model: o.model, rung: o.rung });
            o.onResponse?.({
                stopReason: markTruncated ? "length" : "stop",
            });
            return script();
        },
    };
}
describe("RF-NARR-MODEL-01 (amended 2026-11-19, RF-3126: no backup models): the ladder runs on the session model only", () => {
    it("without a chain the ladder behaves exactly as before (primary only, no model stamp)", async () => {
        const h = harnessTimers();
        const primary = entry(() => Promise.reject(ABORT));
        const q = narrativeQueryFor(primary, undefined, undefined, {}, h.ladder);
        const callOpts = { phase: "reflection.query", leaseMs: 90_000 };
        await flush();
        const out = await q("p", callOpts).catch((e) => e);
        expect(out).toBe(ABORT);
        expect(primary.attempts.map((a) => a.rung)).toEqual([1, 2, 3]);
        expect(primary.attempts.every((a) => a.model === undefined)).toBe(true);
        expect(callOpts.modelTrace).toBeUndefined();
    });
});
