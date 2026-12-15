// tests/unit/narrative-synthesis-validation.test.ts
//
// RF-NARR-VAL-01..06: with the shipped phase budgets, the narrative sections
// must publish the MODEL'S SYNTHESIS — never the model's deliberation.
//
// This is the validation battery for the 2026-11-10 incident: [SITUATION] and
// [CONTEXT] rendered "[non-text-fallback] <deliberation>" instead of a
// synthesis, and [reinforcement] carried a fabricated "+0".
//
// The reproduction harness is tests/helpers/budget-provider.ts: it charges the
// model's reasoning against the provider ceiling exactly like the real
// provider, so this file FAILS on the shipped code and PASSES on the fix —
// with no network call. Every pre-existing narrative fake returns text
// unconditionally and therefore cannot see the defect at all.
//
// Contract pinned here:
//   RF-NARR-VAL-01  the [CONTEXT] section publishes the model's synthesis;
//   RF-NARR-VAL-02  the [SITUATION] section publishes the model's synthesis;
//   RF-NARR-VAL-03  the [REFLECTION] section publishes the MODEL's score;
//   RF-NARR-VAL-04  no section renders the non-text-fallback marker;
//   RF-NARR-VAL-05  no section renders the model's deliberation;
//   RF-NARR-VAL-06  the provider was asked for a bounded reasoning budget.
import { describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import { createHostRegistryBackend } from "../../src/rlm/backend.js";
import { narrativeQueryFor } from "../../src/repl/rlm-wiring.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { runLearnerPipeline } from "../../src/repl/learner-pipeline.js";
import { makeBudgetRegistry, fakeModel, thinkingBudgetOf } from "../helpers/budget-provider.js";
import { baseInput, makeClock, makeTimers, REFLECTION_SCORED, SITUATION_TEXT, SPECIFIC, tmpRoot, } from "./narrative-harness.js";
const MARKER = "[non-text-fallback]";
describe("RF-NARR-VAL-01..06: the narrative sections publish the model's synthesis", () => {
    it("RF-NARR-VAL-01..06: a reasoning-then-answering provider yields a real synthesis and the model's score", async () => {
        const tmp = tmpRoot("narr-val-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            const registry = makeBudgetRegistry({
                specific: SPECIFIC,
                reflection: REFLECTION_SCORED,
                situation: SITUATION_TEXT,
            });
            const backend = createHostRegistryBackend(registry, fakeModel());
            const rlm = {
                llmQuery: (prompt, opts) => backend.complete(prompt, opts),
            };
            // The narrative seam owns the reasoning budget: the phase ceiling carries
            // the answer, the thinking budget keeps the reasoning from eating it.
            const query = narrativeQueryFor(rlm, undefined, undefined, {
                thinkingBudgetTokens: 512,
            });
            const result = await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: query,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            // RF-NARR-VAL-04/05: the marker and the deliberation never reach a section.
            const sections = [result.contextSection ?? "", result.situationSection ?? "", result.reflection ?? ""];
            for (const section of sections) {
                expect(section).not.toContain(MARKER);
                expect(section).not.toContain("We need answer in Portuguese BR");
            }
            // RF-NARR-VAL-01: the [CONTEXT] body is the model's own prose.
            expect(result.contextSection ?? "").toContain("greeting");
            // RF-NARR-VAL-02: the [SITUATION] body is the model's own prose.
            expect(result.situationSection ?? "").toContain("working copy");
            // RF-NARR-VAL-03: the reinforcement score is the model's, not a +0.
            expect(result.reflection ?? "").toContain("[score:+7]");
            expect(result.reflection ?? "").not.toContain("[score:+0]");
            // RF-NARR-VAL-06: every narrative call asked for a bounded reasoning.
            // RF-NARR-PROVIDER-01 (2026-11-11, exception b): the bound is read from
            // pi-ai's vocabulary (`reasoningEffort` + the per-level `thinkingBudgets`
            // object). The legacy `thinkingBudgetTokens` key was asserted here; no
            // provider reads it.
            expect(registry.calls.length).toBeGreaterThan(0);
            for (const call of registry.calls) {
                // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): no call asks for reasoning.
                expect(thinkingBudgetOf(call.options) ?? 0).toBe(0);
                expect(call.truncated).toBe(false);
            }
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
