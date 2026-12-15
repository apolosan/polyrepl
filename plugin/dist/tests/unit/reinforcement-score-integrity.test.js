// tests/unit/reinforcement-score-integrity.test.ts
//
// RF-NARR-SCORE-01..03: a FABRICATED reinforcement score must never reach the
// learner.
//
// Root cause (2026-11-10): the [REFLECTION] call returned no text (the
// reasoning ate the whole provider ceiling), so the harness synthesized
// "[score: +0]" (normalize-reflection.ts, SYNTHESIZED_REINFORCEMENT). The score
// parser accepted it, and the unsupervised learner recorded
// (environment, action, 0) pairs — the reinforcement signal of the whole
// pipeline was dead while the corpus looked healthy.
//
// Contract pinned here:
//   RF-NARR-SCORE-01  the parser rejects a harness-synthesized score;
//   RF-NARR-SCORE-02  a model-produced score is still parsed;
//   RF-NARR-SCORE-03  a degraded reflection yields NO score at all.
import { describe, expect, it } from "vitest";
import { parseReinforcementScore } from "../../src/repl/learning-v3.js";
import { generateReflection } from "../../src/repl/reflection.js";
import { SYNTHESIZED_REINFORCEMENT } from "../../src/repl/normalize-reflection.js";
const MARKER = "[non-text-fallback]";
const REASONING_ONLY = MARKER +
    "\nWe need answer in Portuguese BR, plain prose only, no lists, at most 2000 chars. " +
    "Active REPL language: js. Turn outcome: the script succeeded.";
const REFLECTION_INPUT = {
    input: "x = 1",
    output: "1\n",
    ok: true,
    stateKeys: [],
    durationMs: 5,
    scriptBytes: 5,
    outputBytes: 2,
    dumpOk: true,
};
describe("RF-NARR-SCORE-01/02: the score parser trusts only the model", () => {
    it("RF-NARR-SCORE-01: a harness-synthesized score is rejected", () => {
        const degraded = `analysis:\n1. [reinforcement] ${SYNTHESIZED_REINFORCEMENT}`;
        expect(parseReinforcementScore(degraded)).toBeUndefined();
    });
    it("RF-NARR-SCORE-02: a model-produced score is parsed", () => {
        const produced = "analysis:\n1. [what] Did it?\n2. [reinforcement] Solid step. [score:+7]";
        expect(parseReinforcementScore(produced)).toBe(7);
    });
});
describe("RF-NARR-SCORE-03: a degraded reflection yields no score", () => {
    it("RF-NARR-SCORE-03: a reasoning-only reflection produces no learning score", async () => {
        const res = await generateReflection(REFLECTION_INPUT, async () => REASONING_ONLY, "js");
        expect(res.llmUsed).toBe(false);
        expect(parseReinforcementScore(res.analysis)).toBeUndefined();
    });
});
