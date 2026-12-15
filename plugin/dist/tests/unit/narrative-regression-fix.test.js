// tests/unit/narrative-regression-fix.test.ts
//
// RF-NARR-REG (docs/REGRESSION_FIX.md §4, §5.1, §6): the narrative-deadline regression
// battery — the failures that silenced the unsupervised learner for nine days.
//
// C1/C3: the shared narrative budget was smaller than the provider latency and the
//       per-call timeout was silently clamped to it, so no call could ever finish.
// C2:    the [SITUATION] call was scheduled AFTER the context+reflection Promise.all,
//       so it always found the budget already spent.
// C5:    [RECOMMENDED_ACTIONS] was gated by a process-local in-memory flag, hiding a
//       valid payload that was sitting on disk.
//
// Every test is hermetic: fake clock, fake timers, injectable sub-LLM query, no python.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { runLearnerPipeline, resetLearnerPipelineForTests, } from "../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { createNarrativeDeadline, narrativeTotalMs } from "../../src/repl/narrative-deadline.js";
import { narrativeQueryFor } from "../../src/repl/rlm-wiring.js";
import "../../src/repl/learning-v3.js";
import { baseInput, flush, makeClock, makeFakeQuery, makeTimers, REFLECTION_SCORED, SITUATION_TEXT, SPECIFIC, tmpRoot, } from "./narrative-harness.js";
const ENV_JEV = "POLYREPL_JEV_ALL";
let savedJev;
beforeEach(() => {
    savedJev = process.env[ENV_JEV];
    delete process.env[ENV_JEV];
    resetLearnerPipelineForTests();
});
afterEach(() => {
    if (savedJev === undefined)
        delete process.env[ENV_JEV];
    else
        process.env[ENV_JEV] = savedJev;
    resetLearnerPipelineForTests();
});
describe("RF-NARR-REG T1 (C2): the situation must not wait for the reflection", () => {
    it("RF-NARR-REG-T1: the situation call starts while the reflection is still pending", async () => {
        const tmp = tmpRoot("narr-reg-t1-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("situation", SITUATION_TEXT);
            // The reflection stays PENDING: the situation must not be scheduled behind it.
            const p = runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            await flush();
            const situationStarted = fake.kinds().includes("situation");
            fake.release("reflection", REFLECTION_SCORED);
            const result = await p;
            expect(situationStarted).toBe(true);
            expect(result.situationSection).toBe(SITUATION_TEXT);
            expect(result.reflection).toContain("[score:+7]");
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
describe("RF-NARR-REG T2 (C5): the recommendations come from the payload on disk", () => {
    it("RF-NARR-REG-T2: a valid recommendations.json renders even when no in-process recommend completed", async () => {
        const tmp = tmpRoot("narr-reg-t2-");
        try {
            rememberLearningActive(true, tmp);
            const dir = path.join(tmp, ".agent", "learning");
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, "recommendations.json"), JSON.stringify({
                ts: 1,
                active: true,
                reason: "ok",
                clusters: 0,
                top_k: 3,
                lines: [
                    {
                        rank: 1,
                        score: 8,
                        similarity: 0.75,
                        action_id: 42,
                        text: "The agent inspected the module and printed a short report.",
                    },
                ],
            }));
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            fake.canned.set("specific", SPECIFIC);
            fake.canned.set("reflection", REFLECTION_SCORED);
            fake.canned.set("situation", SITUATION_TEXT);
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            expect(result.learningSections.recommendedActions).toBeDefined();
            expect(result.learningSections.recommendedActions ?? "").toContain("The agent inspected the module");
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
describe("RF-NARR-REG T4 (C1): the narrative budget honors the 60 s ceiling", () => {
    // RNF-SF-01 amends C1, RE-AMENDED 2026-11-10 by owner instruction: the
    // narrative budget is AT MOST 60 s (the previous owner correction raised
    // 120 s to 20 s; the current instruction raises it to 60 s for the ladder
    // arithmetic). POLYREPL_NARRATIVE_TOTAL_MS may only LOWER the budget.
    // The clamp is still honored (a value below the ceiling is taken verbatim) and a
    // junk value still falls back to the default -- the case keeps its C1 intent.
    it("RF-NARR-REG-T4: POLYREPL_NARRATIVE_TOTAL_MS never raises the budget above the 60 s ceiling", () => {
        // Above the ceiling: clamped down to the ceiling, never honored as-is.
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "120000" })).toBe(60_000);
        // Below the ceiling: the configured value is honored verbatim.
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "45000" })).toBe(45_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "5000" })).toBe(5_000);
        // Junk and absent: the documented default.
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "not-a-number" })).toBe(60_000);
        expect(narrativeTotalMs({})).toBe(60_000);
    });
});
describe("RF-NARR-REG T6 (C8): a degraded pipeline must be loud", () => {
    it("RF-NARR-REG-T6: the [LEARNING] section names the exhausted narrative budget", async () => {
        const tmp = tmpRoot("narr-reg-t6-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(c.clock);
            // The specific analysis burns more time than the configured budget.
            fake.canned.set("specific", () => {
                c.advance(5_000);
                return SPECIFIC;
            });
            fake.canned.set("reflection", REFLECTION_SCORED);
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: fake.query,
                narrativeTotalMs: 1_000,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            expect(result.learningSections.learning ?? "").toContain("narrative budget exceeded");
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
describe("RF-NARR-REG T5 (C3): the per-call timeout must not be clamped by the shared window", () => {
    it("RF-NARR-REG-T5: the query keeps its own per-call budget when the shared window is nearly spent", async () => {
        const c = makeClock();
        const timers = makeTimers();
        const deadline = createNarrativeDeadline({
            totalMs: 12_000,
            now: () => c.now(),
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
        });
        c.advance(11_000); // 1 s left in the shared window
        const captured = {};
        const rlm = {
            llmQuery: async (_prompt, opts) => {
                captured.timeoutMs = opts?.timeoutMs;
                return "ok";
            },
        };
        const query = narrativeQueryFor(rlm, undefined, deadline);
        await query?.("prompt");
        // RF-NARR-LADDER-02 (2026-11-10): the per-call budget is the LADDER rung
        // value, and it is still independent of the shared window — with 1 s left
        // the call keeps its full rung-1 timeout (10 000 ms), never a window clamp.
        expect(captured.timeoutMs).toBe(10_000);
    });
});
