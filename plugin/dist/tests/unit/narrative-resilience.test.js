// tests/unit/narrative-resilience.test.ts
//
// RF-NARR-RES (2026-11-08): every sub-LLM section must return content regardless of
// the model, the provider quota, and the script duration.
//
// Observed defects (this session, .agent/events.log):
//   - a long script turn pushed narrativeEffectiveBudgetMs to 0 (elapsed >= 59.5 s),
//     so [SITUATION] and [REFLECTION] were rejected before the call started — with a
//     HEALTHY model. The narrative pool was sized against the whole turn, not the phase.
//   - the [RECOMMENDED_ACTIONS] refresh was gated on a FRESH situation, so once the
//     situation stopped landing the SAME on-disk payload was re-rendered for ~15 turns.
//   - a provider quota change (429) turned both sections into a bare notice.
//
// Contract pinned here:
//   RF-NARR-RES-01  a long script still leaves a usable narrative budget;
//   RF-NARR-RES-02  [REFLECTION] carries evidence-derived text with no sub-LLM at all;
//   RF-NARR-RES-03  [REFLECTION] keeps the failure notice AND the evidence text;
//   RF-NARR-RES-04  [SITUATION] carries evidence-derived text when the sub-LLM fails;
//   RF-NARR-RES-05  [RECOMMENDED_ACTIONS] refreshes even when the situation degraded;
//   RF-NARR-RES-06  the deterministic fallback is pure and bounded.
import { describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import { runLearnerPipeline } from "../../src/repl/learner-pipeline.js";
import { buildReflectionFallback, buildSituationFallback, FALLBACK_TEXT_CAP, } from "../../src/repl/narrative-fallback.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { baseInput, flush, makeClock, makeFakeQuery, makeTimers, REFLECTION_SCORED, SITUATION_TEXT, SPECIFIC, tmpRoot, } from "./narrative-harness.js";
import { narrativeFallbackViaCore } from "../../src/wasm/ops.js";
const ENV = "runtime facts: node 22, linux";
describe("RF-NARR-RES-01: a long script must not silence the narrative", () => {
    it("RF-NARR-RES-01: a turn whose script consumed the ceiling still yields populated sections", async () => {
        const tmp = tmpRoot("narr-res-01-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            fake.canned.set("situation", SITUATION_TEXT);
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                // The script alone outlived the whole turn ceiling (a 10 minute test run).
                turnEntryMs: c.clock.t - 600_000,
                envBody: ENV,
            }));
            // No budget left: the sub-LLM cannot run, and the sections still carry evidence.
            expect(result.reflection).toContain("duration_ms: 5");
            expect(result.reflection).toContain("NARRATIVE_DEADLINE_EXCEEDED");
            expect(result.situationSection).toContain("node 22");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RF-NARR-RES-02/03: the reflection always carries evidence", () => {
    it("RF-NARR-RES-02: with NO sub-LLM the reflection body describes the turn", async () => {
        const tmp = tmpRoot("narr-res-02-");
        try {
            const c = makeClock();
            const timers = makeTimers();
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {}));
            expect(result.reflection).toContain("sub-LLM not active");
            expect(result.reflection).toContain("duration_ms: 5");
            expect(result.reflection).toContain("status: ok");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
    it("RF-NARR-RES-03: a failing sub-LLM keeps the notice and appends the evidence", async () => {
        const tmp = tmpRoot("narr-res-03-");
        try {
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", new Error("PROVIDER_ABORTED: quota"));
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, { llmQuery: fake.query }));
            expect(result.reflection).toContain("sub-LLM generation failed");
            expect(result.reflection).toContain("PROVIDER_ABORTED");
            expect(result.reflection).toContain("duration_ms: 5");
            expect(result.reflection).toContain("action: lua script");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RF-NARR-RES-04: the situation always carries the environment facts", () => {
    it("RF-NARR-RES-04: a failing sub-LLM still yields a situation section with the env body", async () => {
        const tmp = tmpRoot("narr-res-04-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            fake.canned.set("situation", new Error("NARRATIVE_DEADLINE_EXCEEDED: situation.query"));
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                envBody: ENV,
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            expect(result.situationSection).toContain("situation unavailable");
            expect(result.situationSection).toContain("NARRATIVE_DEADLINE_EXCEEDED");
            expect(result.situationSection).toContain("node 22");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RF-NARR-RES-05: the recommendations refresh independently", () => {
    it("RF-NARR-RES-05: a degraded situation still kicks the background refresh", async () => {
        const tmp = tmpRoot("narr-res-05-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            fake.canned.set("situation", new Error("PROVIDER_ERROR: 429 quota"));
            let requested = 0;
            await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                envBody: ENV,
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: {
                    request: async () => {
                        requested += 1;
                        return { ok: true, result: {} };
                    },
                },
            }));
            expect(requested).toBe(1);
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
    it("RF-NARR-RES-05: an identical DEGRADED situation refreshes again on the next turn", async () => {
        // Ruling (JEV, p=0.87) option (b): the refresh fires when the rendered section
        // changed OR the previous payload was a degraded fallback. Gating on the
        // signature alone froze the section for exactly as long as the provider kept
        // failing, because a degraded fallback renders the SAME text every turn.
        const tmp = tmpRoot("narr-res-05-degraded-refresh-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            // The provider keeps failing, so both turns render the identical fallback body.
            fake.canned.set("situation", new Error("PROVIDER_ERROR: 429 quota"));
            let requested = 0;
            const recommendChannel = {
                request: async () => {
                    requested += 1;
                    return { ok: true, result: {} };
                },
            };
            const runTurn = () => runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                envBody: ENV,
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel,
            }));
            const first = await runTurn();
            for (let i = 0; i < 20 && requested < 1; i += 1)
                await flush();
            expect(requested, "the first degraded turn kicks the refresh").toBe(1);
            const second = await runTurn();
            for (let i = 0; i < 20 && requested < 2; i += 1)
                await flush();
            // The rendered section is IDENTICAL — only the degradation makes it refresh.
            expect(second.situationSection).toBe(first.situationSection);
            expect(requested, "a degraded fallback must not freeze the recommendations").toBe(2);
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RF-NARR-RES-06: the fallback is pure, bounded and model-free", () => {
    it("RF-NARR-RES-06: the reflection fallback is deterministic and capped", () => {
        const input = {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234,
            bytes: 42,
            outputBytes: 7,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        };
        const a = buildReflectionFallback(input);
        const b = buildReflectionFallback(input);
        expect(a).toBe(b);
        expect(a).toContain("PROVIDER_ERROR: 429");
        expect(a).toContain("- analysis: deterministic (no sub-LLM output)");
        expect(a.length).toBeLessThanOrEqual(FALLBACK_TEXT_CAP);
    });
    it("RF-NARR-RES-06: the situation fallback keeps the environment facts and drops nothing", () => {
        const text = buildSituationFallback({
            reason: "situation unavailable - no sub-LLM",
            envBody: ENV,
            contextGeneral: "the agent fixed the budget",
            language: "lua",
            turn: 3,
        });
        expect(text).toContain("node 22");
        expect(text).toContain("turn: 3");
        expect(text).toContain("no sub-LLM");
    });
    it("RF-NARR-RES-06: the WASM core and the TypeScript spec agree on the fallback", async () => {
        const input = {
            reason: "PROVIDER_ERROR: 429",
            status: "error",
            durationMs: 1234,
            bytes: 42,
            outputBytes: 7,
            stateDiff: "added=[alpha] removed=[]",
            actionLine: "action: js script → error · 7B (1234ms)",
            language: "js",
        };
        const fromCore = await narrativeFallbackViaCore({ kind: "reflection", ...input });
        expect(fromCore).toBe(buildReflectionFallback(input));
    });
});
