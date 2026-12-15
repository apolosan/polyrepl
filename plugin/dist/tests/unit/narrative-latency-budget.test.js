// tests/unit/narrative-latency-budget.test.ts
//
// RF-NARR-LAT (2026-11-08): the narrative phases must FIT the shared 20 s budget.
//
// Measured on the reference host (journal .agent/events.log + a live sub-LLM probe):
//   - provider floor ~4-5 s per call, ~180 output tokens/s;
//   - the [CONTEXT] call generated 3577 tokens (~14 KB) while the code keeps 2000
//     chars -> it burned the whole shared pool and starved [SITUATION];
//   - the [REFLECTION] call took 12.3-14.5 s while its own cap was 12 s -> the
//     analysis was dropped ("analysis unavailable") in nearly every turn.
//
// The battery pins the invariants of the fix:
//   RF-NARR-LAT-01  the provider request carries the phase token budget;
//   RF-NARR-LAT-02  a call without a token budget keeps the legacy request shape;
//   RF-NARR-LAT-03  the narrative query forwards the token budget to the backend;
//   RF-NARR-LAT-04  every narrative phase asks the provider for a bounded body;
//   RF-NARR-LAT-05  the reflection prompt bounds the findings (fits the budget);
//   RF-NARR-LAT-06  a reflection outliving the old 12 s window still lands;
import { describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import { createHostRegistryBackend } from "../../src/rlm/backend.js";
import { narrativeQueryFor } from "../../src/repl/rlm-wiring.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { runLearnerPipeline, REFLECTION_PHASE_CAP_MS, REFLECTION_MAX_TOKENS, CONTEXT_MAX_TOKENS, SITUATION_MAX_TOKENS, } from "../../src/repl/learner-pipeline.js";
import { NARRATIVE_POOL_TOKEN_CAPACITY } from "../../src/repl/narrative-budget.js";
import { baseInput, flush, makeClock, makeFakeQuery, makeTimers, REFLECTION_SCORED, SITUATION_TEXT, SPECIFIC, tmpRoot, } from "./narrative-harness.js";
function fakeAssistant(text) {
    return {
        role: "assistant",
        content: [{ type: "text", text }],
        stopReason: "stop",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
    };
}
function fakeModel() {
    return { id: "test-model", provider: "test", api: "openai-completions" };
}
function recordingRegistry(seen) {
    return {
        complete: async (_m, _c, o) => {
            seen.options = o;
            return fakeAssistant("ok");
        },
    };
}
function kindOfPrompt(prompt) {
    if (prompt.includes("SITUATION CAPTURE"))
        return "situation";
    if (prompt.includes("PREVIOUS GENERAL"))
        return "merge";
    if (prompt.includes("ACTION EVIDENCE"))
        return "specific";
    return "reflection";
}
describe("RF-NARR-LAT-01/02: the provider request carries the phase token budget", () => {
    it("RF-NARR-LAT-01: the provider options carry maxTokens when the call sets one", async () => {
        const seen = {};
        const backend = createHostRegistryBackend(recordingRegistry(seen), fakeModel());
        await backend.complete("prompt", { maxTokens: 512 });
        expect(seen.options?.maxTokens).toBe(512);
    });
    it("RF-NARR-LAT-02: a call without a token budget keeps the legacy request shape", async () => {
        const seen = {};
        const backend = createHostRegistryBackend(recordingRegistry(seen), fakeModel());
        await backend.complete("prompt");
        expect(seen.options === undefined || !("maxTokens" in seen.options)).toBe(true);
    });
});
describe("RF-NARR-LAT-03: the narrative query forwards the token budget", () => {
    it("RF-NARR-LAT-03: narrativeQueryFor passes maxTokens to the sub-LLM call", async () => {
        const captured = {};
        const rlm = {
            llmQuery: async (_prompt, opts) => {
                captured.maxTokens = opts?.maxTokens;
                return "ok";
            },
        };
        // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): every rung is reasoning-off and floors
        // the ceiling at MIN_ANSWER_TOKENS (1024); a budget above the floor is forwarded verbatim.
        const query = narrativeQueryFor(rlm, undefined, undefined, { maxTokens: 1280 });
        await query?.("prompt");
        expect(captured.maxTokens).toBe(1280);
    });
});
describe("RF-NARR-LAT-04: every narrative phase requests a bounded body", () => {
    it("RF-NARR-LAT-04: the context, reflection and situation calls carry their own token budget", async () => {
        const tmp = tmpRoot("narr-lat-04-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            fake.canned.set("situation", SITUATION_TEXT);
            const seen = new Map();
            const query = async (prompt, opts) => {
                seen.set(kindOfPrompt(prompt), opts?.maxTokens);
                return fake.query(prompt);
            };
            await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: query,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            expect(seen.get("specific")).toBe(CONTEXT_MAX_TOKENS);
            expect(seen.get("reflection")).toBe(REFLECTION_MAX_TOKENS);
            expect(seen.get("situation")).toBe(SITUATION_MAX_TOKENS);
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RF-NARR-LAT-05: the reflection body fits its token budget", () => {
    it("RF-NARR-LAT-05: the reflection prompt asks for at most 8 findings", async () => {
        const tmp = tmpRoot("narr-lat-05-");
        try {
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            let reflectionPrompt = "";
            const query = async (prompt) => {
                if (kindOfPrompt(prompt) === "reflection")
                    reflectionPrompt = prompt;
                return fake.query(prompt);
            };
            await runLearnerPipeline(baseInput(tmp, c.clock, timers, { llmQuery: query }));
            expect(reflectionPrompt).toContain("At most 8 findings");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
describe("RNF-NARR-LAT-01: the reflection phase window covers the measured latency", () => {
    it("RNF-NARR-LAT-01: a reflection that outlives the old 12 s window still lands", async () => {
        const tmp = tmpRoot("narr-lat-06-");
        try {
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            // The reflection stays pending: the old 12 s phase cap used to drop it.
            const pending = runLearnerPipeline(baseInput(tmp, c.clock, timers, { llmQuery: fake.query, narrativeTotalMs: 20_000 }));
            await flush();
            timers.fireMs(12_000);
            fake.release("reflection", REFLECTION_SCORED);
            const result = await pending;
            expect(result.reflection).toContain("[score:+7]");
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
    it("RNF-NARR-LAT-02: the reflection phase cap stays inside the 20 s user contract", () => {
        expect(REFLECTION_PHASE_CAP_MS).toBeGreaterThanOrEqual(15_000);
        expect(REFLECTION_PHASE_CAP_MS).toBeLessThanOrEqual(20_000);
    });
    it("RNF-NARR-LAT-03: the sequential narrative chain fits the shared 20 s pool", () => {
        // RF-NARR-LAT-03 (AMENDED 2026-11-10, exception a+d — registered in
        // .agent/tests_modified.json): the provider ceiling now carries the ANSWER
        // ROOM plus the bounded thinking budget, so this guard counts the THREE
        // sequential calls (specific + merge + situation) against the pool's token
        // capacity (20 s at the measured ~180 tok/s). The previous literals counted
        // only two calls and were calibrated on a ceiling the reasoning consumed
        // entirely — they guaranteed NO answer at all (the 2026-11-10 incident).
        expect(2 * CONTEXT_MAX_TOKENS + SITUATION_MAX_TOKENS).toBeLessThanOrEqual(NARRATIVE_POOL_TOKEN_CAPACITY);
        expect(REFLECTION_MAX_TOKENS).toBeLessThanOrEqual(2880);
    });
});
