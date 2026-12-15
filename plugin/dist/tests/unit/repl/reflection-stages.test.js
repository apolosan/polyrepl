// tests/unit/repl/reflection-stages.test.ts
//
// RF-NARR-SPLIT-01..03 + RF-NARR-PAIR-01: the [REFLECTION] split.
//
// Stage A (pre-script): the 9 prose axes from [INPUT] ONLY — no output block,
// no [reinforcement] requirement. Stage B (post-script): ONLY the
// [reinforcement] line from [INPUT] + [OUTPUT]. The merge keeps RF-205
// (questions), RF-206 (declarative reinforcement, last) and the single action
// line; a stage B failure yields prose WITHOUT a score, and the model's score
// must reach the unsupervised-learning pair lane.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildStageAPrompt, generateReflectionStageA, buildStageBPrompt, generateReflectionStageB, mergeReflectionStages, } from "../../../src/repl/reflection-stages.js";
import { formatReflection } from "../../../src/repl/reflection.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import { recordLearnerTurn } from "../../../src/repl/learner-pipeline.js";
import { NarrativeDeadlineExceededError } from "../../../src/repl/narrative-deadline.js";
const recordCliCalls = [];
vi.mock("../../../src/repl/learning-v3.js", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        runRecordTurnCli: async (...args) => {
            recordCliCalls.push(args);
        },
    };
});
vi.mock("../../../src/repl/learning-telemetry.js", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        appendTelemetryIfLearning: () => undefined,
        triggerConsolidationIfLearning: () => undefined,
    };
});
function reflInput() {
    return {
        input: "print('hi')",
        output: "hi\n",
        ok: true,
        stateKeys: [],
        durationMs: 5,
        scriptBytes: 10,
        outputBytes: 3,
        dumpOk: true,
    };
}
const STAGE_A_OK = "1. [what] What does the script do? It prints a greeting?";
const STAGE_B_OK = "1. [reinforcement] Steady step on the surface. [score:+7]";
describe("RF-NARR-SPLIT-01: stage A reads [INPUT] only", () => {
    it("the stage A prompt carries the script and NO output block", () => {
        const prompt = buildStageAPrompt(reflInput(), "lua");
        expect(prompt).toContain("REFLECTION STAGE A");
        expect(prompt).toContain("print('hi')");
        expect(prompt).not.toContain("OUTPUT");
        expect(prompt).toContain("Do NOT emit");
    });
    it("stage A keeps the prose axes and STRIPS a disobedient [reinforcement] line", async () => {
        const disobedient = `${STAGE_A_OK}\n2. [reinforcement] I was told not to. [score:+5]`;
        const res = await generateReflectionStageA(reflInput(), async () => disobedient, "lua");
        expect(res.llmUsed).toBe(true);
        expect(res.analysis).toContain("What does the script do?");
        expect(res.analysis).not.toContain("[reinforcement]");
        expect(parseReinforcementScore(res.analysis)).toBeUndefined();
    });
    it("a stage A provider failure degrades with a fallback body and a typed cause", async () => {
        const res = await generateReflectionStageA(reflInput(), async () => {
            throw new Error("HTTP 500");
        }, "lua");
        expect(res.llmUsed).toBe(false);
        expect(res.analysis).not.toBe("");
        expect(res.cause).toBe("provider");
    });
    it("a stage A budget exhaustion is named budget, never provider", async () => {
        const res = await generateReflectionStageA(reflInput(), async () => {
            throw new NarrativeDeadlineExceededError("reflection.query");
        }, "lua");
        expect(res.cause).toBe("budget");
    });
});
describe("RF-NARR-SPLIT-02: stage B reads [INPUT] + [OUTPUT] and yields ONLY the verdict", () => {
    it("the stage B prompt carries the input and the output", () => {
        const prompt = buildStageBPrompt(reflInput(), "lua");
        expect(prompt).toContain("REINFORCEMENT VERDICT");
        expect(prompt).toContain("print('hi')");
        expect(prompt).toContain("hi");
    });
    it("stage B extracts and clamps the model's score line", async () => {
        const res = await generateReflectionStageB(reflInput(), async () => "1. [reinforcement] Almost there. [score:+99]", "lua");
        expect(res.llmUsed).toBe(true);
        expect(res.reinforcementLine).toContain("[score:+10]");
        expect(res.reinforcementLine).not.toContain("+99");
    });
    it("a score without the [reinforcement] marker is still the model's verdict (re-marked, not fabricated)", async () => {
        const res = await generateReflectionStageB(reflInput(), async () => "Steady progress on the surface. [score:+3]", "lua");
        expect(res.reinforcementLine).toContain("[reinforcement]");
        expect(res.reinforcementLine).toContain("[score:+3]");
    });
    it("a reasoning-only stage B yields NO line and the reasoning-only cause", async () => {
        const res = await generateReflectionStageB(reflInput(), async () => "[non-text-fallback]\nWe need answer only. Need verdict.", "lua");
        expect(res.llmUsed).toBe(false);
        expect(res.reinforcementLine).toBeUndefined();
        expect(res.cause).toBe("reasoning-only");
    });
    it("a stage B failure yields NO line and the provider cause", async () => {
        const res = await generateReflectionStageB(reflInput(), async () => {
            throw new Error("HTTP 503");
        }, "lua");
        expect(res.reinforcementLine).toBeUndefined();
        expect(res.cause).toBe("provider");
    });
});
describe("RF-NARR-SPLIT-03: the merged [REFLECTION] body", () => {
    it("keeps RF-205 questions and RF-206 (reinforcement last, declarative, clamped)", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => "1. [what] What was done? A greeting?\n2. [why] Why? To probe?", "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => STAGE_B_OK, "lua");
        const merged = mergeReflectionStages(stageA, stageB, reflInput());
        expect(merged.llmUsed).toBe(true);
        const lines = merged.analysis.split("\n").filter((l) => l.trim() !== "");
        const reinforcementIdx = lines.findIndex((l) => l.includes("[reinforcement]"));
        expect(reinforcementIdx).toBe(lines.length - 1);
        expect(merged.analysis).toContain("A greeting?");
        expect(merged.analysis).toContain("[score:+7]");
    });
    it("renders the deterministic action line EXACTLY once", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => STAGE_A_OK, "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => STAGE_B_OK, "lua");
        const merged = mergeReflectionStages(stageA, stageB, reflInput());
        const rendered = formatReflection(merged);
        const count = rendered
            .split("\n")
            .filter((l) => l.trim() === merged.actionSummary.trim()).length;
        expect(count).toBe(1);
    });
    it("a stage B failure yields prose WITHOUT a score (no fabricated score)", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => STAGE_A_OK, "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => {
            throw new Error("HTTP 503");
        }, "lua");
        const merged = mergeReflectionStages(stageA, stageB, reflInput());
        expect(merged.analysis).toContain("What does the script do?");
        expect(merged.analysis).not.toContain("[score:");
        expect(parseReinforcementScore(merged.analysis)).toBeUndefined();
        expect(merged.cause).toBe("provider");
    });
    it("a stage A failure yields the deterministic body with the stage B score riding it (never alone)", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => {
            throw new Error("HTTP 500");
        }, "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => STAGE_B_OK, "lua");
        const merged = mergeReflectionStages(stageA, stageB, reflInput());
        expect(merged.llmUsed).toBe(false);
        expect(merged.cause).toBe("provider");
        expect(parseReinforcementScore(merged.analysis)).toBe(7);
    });
});
describe("RF-NARR-PAIR-01: the score reaches the learning tuple lane", () => {
    beforeEach(() => {
        recordCliCalls.length = 0;
    });
    it("a merged reflection with a model score records the (env, action, score) tuple", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => STAGE_A_OK, "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => STAGE_B_OK, "lua");
        const merged = formatReflection(mergeReflectionStages(stageA, stageB, reflInput()));
        await recordLearnerTurn({
            projectRoot: "/tmp/polyrepl-pair-test",
            language: "lua",
            code: "print('hi')",
            ok: true,
            durationMs: 5,
            rawOutput: "hi\n",
            envelope: "e",
            reflection: merged,
            situationSection: "The working copy is clean.",
            learningActive: true,
            learnerPython: {},
            dumpOk: true,
            ctx: {},
        });
        expect(recordCliCalls.length).toBe(1);
        const [root, situation, action, score] = recordCliCalls[0];
        expect(root).toBe("/tmp/polyrepl-pair-test");
        expect(situation).toContain("working copy");
        expect(score).toBe(7);
    });
    it("without a stage B score the pair is skipped (never fabricated)", async () => {
        const stageA = await generateReflectionStageA(reflInput(), async () => STAGE_A_OK, "lua");
        const stageB = await generateReflectionStageB(reflInput(), async () => {
            throw new Error("HTTP 503");
        }, "lua");
        const merged = formatReflection(mergeReflectionStages(stageA, stageB, reflInput()));
        await recordLearnerTurn({
            projectRoot: "/tmp/polyrepl-pair-test",
            language: "lua",
            code: "print('hi')",
            ok: true,
            durationMs: 5,
            rawOutput: "hi\n",
            envelope: "e",
            reflection: merged,
            situationSection: "s",
            learningActive: true,
            learnerPython: {},
            dumpOk: true,
            ctx: {},
        });
        expect(recordCliCalls.length).toBe(0);
    });
});
