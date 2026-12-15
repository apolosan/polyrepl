// tests/unit/repl/narrative-rung-budget.test.ts
//
// docs/FIX_PLAN_2026-11-11-B.md — the [REFLECTION] 5W2H sub-sections lost to the
// narrative ladder.
//
// Measured defect (.agent/events.log, 2026-11-11): the provider ignores the
// per-rung `timeoutMs` (10 000 ms requested, up to 39 276 ms observed), the ladder
// escalates into a rung the 25 s stage-A lease cannot pay for, the phase cap
// aborts the escalated call mid-flight and the whole stage A output is lost.
//
//   RF-NARR-LADDER-06  the rung budget is a provider HINT; the phase cap is the only deadline (F1)
//   RF-NARR-LADDER-07  a rung the remaining lease cannot pay for is REFUSED (F2a)
//   RF-NARR-LADDER-08  the rung budgets are NOMINAL; the shares stay admission-only (B1, F2b)
//   RF-NARR-LADDER-09  end-to-end: a 17.5 s stall of rung 1 inside the 26 s lease still yields the prose
//   RF-NARR-LADDER-10  provider errors never escalate; host timeouts do (guard)
//   RF-NARR-TRUNC-05/06 a `stopReason: "length"` body is a rung failure (F3)
//   RF-NARR-ENUM-01/02 the 5W2H numbering; the verdict continues it (F4, amended 2026-11-11)
//   RF-NARR-CAP-03     a phase cap is journalled and degrades without partial prose
//   RF-NARR-SYNTH-01   the synthesized reinforcement line is numbered + localized (F5)
//
// Deterministic: fake clock + fake timers (the harness), no real sleep, no network.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { NARRATIVE_RUNG_MS, NARRATIVE_RUNG_SHARES, NARRATIVE_RUNG_SAFETY_MARGIN_MS, narrativeRungMs, } from "../../../src/repl/narrative-budget.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { createNarrativeDeadline, NarrativeDeadlineExceededError, } from "../../../src/repl/narrative-deadline.js";
import { generateReflectionStageA, generateReflectionStageB, mergeReflectionStages, } from "../../../src/repl/reflection-stages.js";
import { formatReflection, generateReflection } from "../../../src/repl/reflection.js";
import { startPreScriptNarrative, resetLearnerPipelineForTests, STAGE_A_LEASE_MS, STAGE_B_LEASE_MS, SITUATION_LADDER_LEASE_MS, } from "../../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { CATALOGS } from "../../../src/i18n/index.js";
import { createHostRegistryBackend } from "../../../src/rlm/backend.js";
import { fakeModel, makeBudgetRegistry } from "../../helpers/budget-provider.js";
import { makeClock, makeTimers, tmpRoot } from "../narrative-harness.js";
const PROSE = "1. [what] What does the script print? A greeting?\n" +
    "2. [why] Why probe the surface first? To confirm the REPL is alive?";
const REASONING_ONLY = "[non-text-fallback]\nWe need answer only. Need produce final analysis.";
const REFLECTION_INPUT = {
    input: 'print("hello")',
    output: "hello",
    ok: true,
    stateKeys: [],
    durationMs: 12,
    scriptBytes: 14,
    outputBytes: 5,
    dumpOk: true,
};
/**
 * A provider that IGNORES both `timeoutMs` and the abort signal (the measured
 * provider of the incident). Each attempt stays pending until the test settles it.
 */
function makeStallingRlm(script) {
    const attempts = [];
    const rlm = {
        llmQuery: (_prompt, opts) => new Promise((resolve, reject) => {
            const settle = (v) => (v instanceof Error ? reject(v) : resolve(v));
            const n = attempts.push({ opts: opts ?? {}, settle });
            const scripted = script?.(n);
            if (scripted !== undefined)
                settle(scripted);
        }),
    };
    return { attempts, rlm };
}
/** Flush the microtask queue (the ladder awaits between rungs). */
async function flush(rounds = 10) {
    for (let i = 0; i < rounds; i++)
        await Promise.resolve();
}
function harness() {
    const clock = makeClock();
    const timers = makeTimers();
    const ladderTimers = {
        now: clock.now,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
    };
    return { clock, timers, ladderTimers };
}
/** Advance the clock by `ms` and fire the host timer armed at exactly `ms`. */
async function elapse(h, ms) {
    h.clock.advance(ms);
    h.timers.fireMs(ms);
    await flush();
}
const roots = [];
afterEach(() => {
    resetLearnerPipelineForTests();
    for (const r of roots.splice(0))
        fs.rmSync(r, { recursive: true, force: true });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-LADDER-06 (amended): the rung budget is a provider hint; the phase cap is the only deadline", () => {
    it("a provider that ignores timeoutMs is NOT cut by the host — a 10.5 s answer is published", async () => {
        const h = harness();
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS });
        await flush();
        expect(attempts.length).toBe(1);
        // No host rung timer is armed at the nominal 10 s mark: the hint is not enforced.
        expect(h.timers.pending.filter((t) => t.ms === NARRATIVE_RUNG_MS[0] && !t.cleared).length).toBe(0);
        h.clock.advance(10_500);
        attempts[0].settle(PROSE);
        expect(await out).toBe(PROSE);
        expect(attempts.length).toBe(1);
    });
    it("each attempt still carries the NOMINAL rung timeout as the provider hint (never lease-relative)", async () => {
        const abort = Object.assign(new Error("PROVIDER_ABORTED: x"), { name: "ProviderAbortedError" });
        const { attempts, rlm } = makeStallingRlm((n) => (n === 1 ? abort : n === 2 ? PROSE : undefined));
        const h = harness();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        expect(await query("p", { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS })).toBe(PROSE);
        expect(attempts[0].opts.timeoutMs).toBe(NARRATIVE_RUNG_MS[0]);
        expect(attempts[1].opts.timeoutMs).toBe(NARRATIVE_RUNG_MS[1]);
        expect(attempts[1].opts.noThinking).toBe(true);
    });
    it("a stalled provider is still bounded by the PHASE cap (the only host deadline)", async () => {
        const h = harness();
        const deadline = createNarrativeDeadline({
            totalMs: 60_000,
            now: h.clock.now,
            setTimeoutFn: h.timers.setTimeoutFn,
            clearTimeoutFn: h.timers.clearTimeoutFn,
        });
        const { attempts, rlm } = makeStallingRlm();
        const raw = narrativeQueryFor(rlm, undefined, deadline, {}, h.ladderTimers);
        const wrapped = deadline.run("reflection.query", () => raw("p", { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS }), STAGE_A_LEASE_MS);
        await flush();
        h.clock.advance(STAGE_A_LEASE_MS);
        h.timers.fireMs(STAGE_A_LEASE_MS);
        await expect(wrapped).rejects.toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(attempts.length).toBe(1);
    });
});
describe("RF-NARR-LADDER-06: the backend joins the rung deadline to the provider request", () => {
    it("RF-NARR-LADDER-06: an aborted rung signal reaches the provider; the caller signal alone is sent by identity", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        const caller = new AbortController();
        const rung = new AbortController();
        rung.abort();
        await backend.complete("p", { signal: caller.signal, rungSignal: rung.signal }).catch(() => undefined);
        const joined = registry.calls[0]?.options?.signal;
        expect(joined).toBeDefined();
        expect(joined.aborted).toBe(true);
        expect(caller.signal.aborted).toBe(false);
        await backend.complete("p", { signal: caller.signal }).catch(() => undefined);
        expect((registry.calls[1]?.options).signal).toBe(caller.signal);
        // the rung channel never leaks into the provider options as its own key
        for (const c of registry.calls)
            expect(Object.keys(c.options ?? {})).not.toContain("rungSignal");
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-LADDER-07: the ladder refuses a rung the lease cannot pay for", () => {
    it("RF-NARR-LADDER-07: after rung 1 burns its nominal 10 s inside a 25 s lease, rung 2 is refused and never called", async () => {
        const h = harness();
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "reflection.query", leaseMs: 25_000 }).catch((e) => e);
        await flush();
        // The provider itself gives up after the nominal rung-1 budget.
        h.clock.advance(NARRATIVE_RUNG_MS[0]);
        attempts[0].settle(Object.assign(new Error("PROVIDER_ABORTED: sub-LLM request aborted"), { name: "ProviderAbortedError" }));
        const err = await out;
        expect(err).toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(err.message).toMatch(/^NARRATIVE_DEADLINE_EXCEEDED: reflection\.query/);
        // rung 2 (nominal 15 s + 1 s margin > the 15 s left) was never paid for.
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-LADDER-07: a rung 1 that burned most of the lease refuses rung 2 (escalation is never started blind)", async () => {
        const h = harness();
        const abort = Object.assign(new Error("PROVIDER_ABORTED: sub-LLM request aborted"), {
            name: "ProviderAbortedError",
        });
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "reflection.query", leaseMs: 25_000 }).catch((e) => e);
        await flush();
        // The provider itself aborts after 17 s (its own timeout fired late).
        h.clock.advance(17_000);
        attempts[0].settle(abort);
        const err = await out;
        expect(err).toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-LADDER-07: the margin is honoured at the boundary (left = rung + margin escalates, one ms less refuses)", async () => {
        for (const [burn, expectedAttempts] of [
            [25_000 - narrativeRungMs(2, 25_000) - NARRATIVE_RUNG_SAFETY_MARGIN_MS, 2],
            [25_000 - narrativeRungMs(2, 25_000) - NARRATIVE_RUNG_SAFETY_MARGIN_MS + 1, 1],
        ]) {
            const h = harness();
            const abort = Object.assign(new Error("PROVIDER_ABORTED: x"), { name: "ProviderAbortedError" });
            const { attempts, rlm } = makeStallingRlm((n) => (n === 2 ? PROSE : undefined));
            const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
            const out = query("p", { phase: "reflection.query", leaseMs: 25_000 }).catch((e) => e);
            await flush();
            h.clock.advance(burn);
            attempts[0].settle(abort);
            await out;
            expect(attempts.length, `burn=${burn}`).toBe(expectedAttempts);
        }
    });
    it("RF-NARR-LADDER-07: the shared pool also bounds the escalation (no lease, nearly spent pool)", async () => {
        const h = harness();
        const deadline = createNarrativeDeadline({
            totalMs: 12_000,
            now: h.clock.now,
            setTimeoutFn: h.timers.setTimeoutFn,
            clearTimeoutFn: h.timers.clearTimeoutFn,
        });
        const abort = Object.assign(new Error("PROVIDER_ABORTED: x"), { name: "ProviderAbortedError" });
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, deadline, {}, h.ladderTimers);
        const out = query("p", { phase: "context.query" }).catch((e) => e);
        await flush();
        h.clock.advance(4_000); // 8 s left in the pool < rung 2 (15 s) + margin
        attempts[0].settle(abort);
        expect(await out).toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-LADDER-07: a reasoning-only rung inside an exhausted lease is refused, not escalated", async () => {
        const h = harness();
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "situation.query", leaseMs: 15_000 }).catch((e) => e);
        await flush();
        h.clock.advance(14_000);
        attempts[0].settle(REASONING_ONLY);
        expect(await out).toBeInstanceOf(NarrativeDeadlineExceededError);
        expect(attempts.length).toBe(1);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-LADDER-08 (amended): the rung budgets are NOMINAL; the shares stay admission-only", () => {
    it("the rung table is nominal for EVERY lease: 10 s / 15 s / 25 s", () => {
        expect([...NARRATIVE_RUNG_MS]).toEqual([10_000, 15_000, 25_000]);
        for (const lease of [undefined, 0, 12_000, 15_000, 26_000, 60_000]) {
            expect([1, 2, 3].map((r) => narrativeRungMs(r, lease))).toEqual([10_000, 15_000, 25_000]);
        }
        // out-of-range rungs still clamp to the table
        expect(narrativeRungMs(0, 26_000)).toBe(10_000);
        expect(narrativeRungMs(9, 26_000)).toBe(25_000);
        // the amended phase leases
        expect(STAGE_A_LEASE_MS).toBe(26_000);
        expect(STAGE_B_LEASE_MS).toBe(20_000); // RF-3114 (2026-11-16, exception d: owner approved D1 "stage B lease 8 s -> 20 s")
        expect(SITUATION_LADDER_LEASE_MS).toBe(25_000); // RF-NARR-SIT-01: pays the measured answer window
    });
    it("NARRATIVE_RUNG_SHARES stays as the ADMISSION policy (documented), never a timeout source", () => {
        expect([...NARRATIVE_RUNG_SHARES]).toEqual([0.4, 0.35, 0.25]);
    });
    it("RF-NARR-LADDER-08: the pre-script pipeline forwards each phase lease to the narrative seam", async () => {
        const root = tmpRoot("polyrepl-rung-budget-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const seen = [];
        await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: (_p, opts) => {
                seen.push(opts ?? {});
                return Promise.resolve(PROSE);
            },
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        await flush();
        const byPhase = new Map(seen.map((o) => [o.phase, o]));
        expect(byPhase.get("situation.query")?.leaseMs).toBe(SITUATION_LADDER_LEASE_MS);
        expect(byPhase.get("reflection.query")?.leaseMs).toBe(STAGE_A_LEASE_MS);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-LADDER-09 (amended): the reported symptom, end to end", () => {
    /** Stage A wired like production: lease (deadline.run) -> ladder -> stalling provider. */
    function stageAUnderLease() {
        const h = harness();
        const deadline = createNarrativeDeadline({
            totalMs: 60_000,
            now: h.clock.now,
            setTimeoutFn: h.timers.setTimeoutFn,
            clearTimeoutFn: h.timers.clearTimeoutFn,
        });
        const { attempts, rlm } = makeStallingRlm();
        const raw = narrativeQueryFor(rlm, undefined, deadline, {}, h.ladderTimers);
        const bounded = (prompt) => deadline.run("reflection.query", (signal) => raw(prompt, { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS, signal, rejectTruncated: true }), STAGE_A_LEASE_MS);
        const task = generateReflectionStageA(REFLECTION_INPUT, bounded, "lua");
        return { h, attempts, task };
    }
    it("RF-NARR-LADDER-09: rung 1 stalling 17.5 s inside the 26 s lease still yields the 5W2H prose", async () => {
        const { h, attempts, task } = stageAUnderLease();
        await flush();
        // The provider answers rung 1 at 17.5 s — PAST the nominal 10 s hint, INSIDE
        // the phase lease. No host cut, no escalation: the prose is published.
        h.clock.advance(17_500);
        attempts[0].settle(PROSE);
        const stageA = await task;
        expect(attempts.length).toBe(1);
        expect(stageA.llmUsed).toBe(true);
        expect(stageA.cause).toBeUndefined();
        expect(stageA.analysis).toMatch(/^1\. \[what\] .+\?$/m);
        expect(stageA.analysis).toMatch(/^2\. \[why\] .+\?$/m);
        expect(stageA.analysis).not.toContain("analysis unavailable");
    });
    it("RF-NARR-LADDER-09: the whole stage completes inside the lease (no phase-cap abort is needed)", async () => {
        const { h, attempts, task } = stageAUnderLease();
        await flush();
        h.clock.advance(17_500);
        attempts[0].settle(PROSE);
        await task;
        expect(h.clock.now()).toBeLessThan(STAGE_A_LEASE_MS);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-LADDER-10: what escalates and what does not (regression guard for RF-NARR-LADDER-03)", () => {
    it("RF-NARR-LADDER-10: a provider (non-abort) error under a lease is terminal — one attempt", async () => {
        const h = harness();
        // RF-3117 (2026-11-16, exception d: owner-approved I4 — transient provider errors get ONE classified retry): a 500 is now transient;
        // the PERMANENT class (bad request) keeps the terminal one-attempt contract this guard pins.
        const boom = new Error("PROVIDER_ERROR: sub-LLM provider request failed (stopReason=error): HTTP 400 bad request");
        const { attempts, rlm } = makeStallingRlm(() => boom);
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        await expect(query("p", { phase: "reflection.query", leaseMs: 25_000 })).rejects.toBe(boom);
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-LADDER-10: a caller abort during a rung is terminal even when the lease could pay", async () => {
        const h = harness();
        const caller = new AbortController();
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, caller.signal, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "reflection.query", leaseMs: 25_000 }).catch((e) => e);
        await flush();
        caller.abort();
        attempts[0].settle(Object.assign(new Error("PROVIDER_ABORTED: user"), { name: "ProviderAbortedError" }));
        const err = await out;
        expect(err).toBeInstanceOf(Error);
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-LADDER-10: a phase-cap abort arriving through the call signal stops the ladder (provider-side abort)", async () => {
        const h = harness();
        const phaseCap = new AbortController();
        const { attempts, rlm } = makeStallingRlm();
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const out = query("p", { phase: "reflection.query", leaseMs: 25_000, signal: phaseCap.signal }).catch((e) => e);
        await flush();
        phaseCap.abort();
        // The provider notices the cancelled phase and gives up its rung.
        attempts[0].settle(Object.assign(new Error("PROVIDER_ABORTED: phase cap"), { name: "ProviderAbortedError" }));
        expect(await out).toBeInstanceOf(Error);
        expect(attempts.length).toBe(1);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-TRUNC-05/06: a length-truncated body is a rung failure", () => {
    /** A provider whose answer per attempt carries a stopReason (via onResponse). */
    function makeTruncatingRlm(script) {
        const attempts = [];
        const rlm = {
            llmQuery: async (_p, opts) => {
                const n = attempts.push(opts ?? {});
                const { text, stopReason } = script(n);
                opts?.onResponse?.({ stopReason });
                return text;
            },
        };
        return { attempts, rlm };
    }
    it("RF-NARR-TRUNC-05: a rung-1 body cut by `length` with no prose axes escalates to the reasoning-off rung", async () => {
        const h = harness();
        const { attempts, rlm } = makeTruncatingRlm((n) => n === 1 ? { text: "1. [wh", stopReason: "length" } : { text: PROSE, stopReason: "stop" });
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        expect(await query("p", { phase: "reflection.query", leaseMs: 25_000, rejectTruncated: true })).toBe(PROSE);
        expect(attempts.length).toBe(2);
        expect(attempts[1].noThinking).toBe(true);
    });
    it("RF-NARR-TRUNC-06: a truncated body WITH prose is still a rung failure (never published half-written)", async () => {
        const h = harness();
        const half = "1. [what] What does the script print? A greeting?\n2. [why] Why probe the surf";
        const { attempts, rlm } = makeTruncatingRlm((n) => n === 1 ? { text: half, stopReason: "length" } : { text: PROSE, stopReason: "stop" });
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        expect(await query("p", { phase: "reflection.query", leaseMs: 25_000, rejectTruncated: true })).toBe(PROSE);
        expect(attempts.length).toBe(2);
    });
    it("RF-NARR-TRUNC-06: truncation on every affordable rung degrades stage A to the deterministic body", async () => {
        const h = harness();
        const half = "1. [what] What does the script print? A gree";
        const { rlm } = makeTruncatingRlm(() => ({ text: half, stopReason: "length" }));
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, (prompt) => query(prompt, { phase: "reflection.query", rejectTruncated: true }), "lua");
        expect(stageA.llmUsed).toBe(false);
        expect(stageA.analysis).not.toContain("A gree");
        expect(stageA.analysis).toMatch(/NARRATIVE_TRUNCATED/);
    });
    it("RF-NARR-TRUNC-06: without the truncation policy the legacy contract holds (the body is returned)", async () => {
        const h = harness();
        const { attempts, rlm } = makeTruncatingRlm(() => ({ text: PROSE, stopReason: "length" }));
        const query = narrativeQueryFor(rlm, undefined, undefined, {}, h.ladderTimers);
        expect(await query("p", { phase: "context.query" })).toBe(PROSE);
        expect(attempts.length).toBe(1);
    });
    it("RF-NARR-TRUNC-05: the pre-script pipeline arms the truncation policy for the reflection only", async () => {
        const root = tmpRoot("polyrepl-rung-trunc-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const seen = [];
        await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: (_p, opts) => {
                seen.push(opts ?? {});
                return Promise.resolve(PROSE);
            },
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        await flush();
        const byPhase = new Map(seen.map((o) => [o.phase, o]));
        expect(byPhase.get("reflection.query")?.rejectTruncated).toBe(true);
        expect(byPhase.get("situation.query")?.rejectTruncated).not.toBe(true);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-ENUM-01/02: the [REFLECTION] enumeration contract", () => {
    const numbered = (body) => body
        .split("\n")
        .map((l) => /^(\d+)\.\s/.exec(l))
        .filter((m) => m !== null)
        .map((m) => Number(m[1]));
    it("RF-NARR-ENUM-01: scrambled 5W2H numbers are renumbered 1..N in canonical order and the verdict continues at N+1", async () => {
        const scrambled = "9. [how] How is the greeting produced? Via print?\n" +
            "4. [what] What does the script do? It prints?\n" +
            "7. [why] Why print first? To probe the REPL?";
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, async () => scrambled, "lua", "pt-br");
        const stageB = await generateReflectionStageB(REFLECTION_INPUT, async () => "1. [reforco] Sondagem limpa da superfície. [score: +8]", "lua", "pt-br");
        const body = formatReflection(mergeReflectionStages(stageA, stageB, REFLECTION_INPUT, "pt-br"));
        expect(numbered(body)).toEqual([1, 2, 3, 4]);
        const lines = body.split("\n").filter((l) => /^\d+\.\s/.test(l));
        expect(lines.map((l) => /\[([^\]]+)\]/.exec(l)?.[1])).toEqual(["what", "why", "how", "reforco"]);
        expect(lines.at(-1)).toMatch(/\[score:\s*\+8\]$/);
    });
    it("RF-NARR-ENUM-01: a verdict the model numbered 7 is published as the next item (N+1)", async () => {
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, async () => PROSE, "lua");
        const stageB = await generateReflectionStageB(REFLECTION_INPUT, async () => "7. Clean probe of the surface. [score: +6]", "lua");
        const body = formatReflection(mergeReflectionStages(stageA, stageB, REFLECTION_INPUT));
        expect(numbered(body)).toEqual([1, 2, 3]);
        expect(body).toMatch(/^3\. \[reinforcement\] Clean probe of the surface\. \[score: \+6\]$/m);
    });
    it("RF-NARR-ENUM-02: a degraded stage A yields exactly one numbered line — the localized verdict", async () => {
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, async () => {
            throw new NarrativeDeadlineExceededError("reflection.query", "phase-cap");
        }, "lua", "pt-br");
        const stageB = await generateReflectionStageB(REFLECTION_INPUT, async () => "1. [reforco] Sondagem limpa. [score: +5]", "lua", "pt-br");
        const body = formatReflection(mergeReflectionStages(stageA, stageB, REFLECTION_INPUT, "pt-br"));
        expect(numbered(body)).toEqual([1]);
        expect(body).toMatch(/^1\. \[reforco\] Sondagem limpa\. \[score: \+5\]$/m);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-CAP-03: a phase cap is observable and degrades without partial prose", () => {
    it("RF-NARR-CAP-03: the cap journals {phase, aborted_by: phase-cap} and stage A publishes no prose", async () => {
        const h = harness();
        const rejections = [];
        const deadline = createNarrativeDeadline({
            totalMs: 60_000,
            now: h.clock.now,
            setTimeoutFn: h.timers.setTimeoutFn,
            clearTimeoutFn: h.timers.clearTimeoutFn,
            onReject: (r) => rejections.push(r),
        });
        const { attempts, rlm } = makeStallingRlm();
        const raw = narrativeQueryFor(rlm, undefined, deadline, {}, h.ladderTimers);
        // A cap tighter than rung 1 (the pool clamp case): the cap fires mid-rung.
        const capMs = 7_000;
        const task = generateReflectionStageA(REFLECTION_INPUT, (prompt) => deadline.run("reflection.query", (signal) => raw(prompt, { phase: "reflection.query", leaseMs: STAGE_A_LEASE_MS, signal }), capMs), "lua");
        await flush();
        await elapse(h, capMs);
        const stageA = await task;
        expect(rejections).toEqual([
            expect.objectContaining({ phase: "reflection.query", abortedBy: "phase-cap" }),
        ]);
        expect(stageA.llmUsed).toBe(false);
        expect(stageA.cause).toBe("budget");
        expect(stageA.analysis).not.toMatch(/\[what\]|\[why\]/);
        // The aborted call is cut and the ladder does not climb behind the cap.
        expect(attempts[0].opts.signal.aborted).toBe(true);
        await elapse(h, narrativeRungMs(1, STAGE_A_LEASE_MS));
        expect(attempts.length).toBe(1);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-SYNTH-01: the synthesized reinforcement line is numbered and localized", () => {
    it("RF-NARR-SYNTH-01: a reasoning-only legacy reflection renders `1. [reforco] …` in pt-BR, never `- [reinforcement]`", async () => {
        const r = await generateReflection(REFLECTION_INPUT, async () => REASONING_ONLY, "lua", "pt-br");
        const marker = CATALOGS["pt-br"]["subsection.marker.reinforcement"];
        expect(r.analysis).not.toContain("- [reinforcement]");
        expect(r.analysis).toMatch(new RegExp(`^1\\. \\[${marker}\\] .*\\[score: \\+0\\]$`, "m"));
    });
    it("RF-NARR-SYNTH-01: with no UI locale the canonical marker is numbered", async () => {
        const r = await generateReflection(REFLECTION_INPUT, async () => REASONING_ONLY, "lua");
        expect(r.analysis).toMatch(/^1\. \[reinforcement\] .*\[score: \+0\]$/m);
        expect(r.analysis).not.toMatch(/^- \[reinforcement\]/m);
    });
});
