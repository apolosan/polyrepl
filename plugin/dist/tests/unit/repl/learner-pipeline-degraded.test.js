// tests/unit/repl/learner-pipeline-degraded.test.ts
//
// RF-NARR-REG-C8 / RNF-SF-02: a degraded pipeline must be LOUD in [LEARNING].
//
// Contract under test (observable behaviour): when the unsupervised learner is ON and
// the [SITUATION] call degrades, the [LEARNING] section NAMES that degradation. The
// deterministic fallback (narrative-fallback.ts) reports `state: null` — the pipeline
// must treat that as degraded, not only the `undefined` of an absent call. A pipeline
// that compares against `undefined` silently reports a healthy learner while the
// section is a fallback, which is exactly the failure this battery pins.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { runLearnerPipeline } from "../../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { baseInput, makeClock, makeFakeQuery, makeTimers, REFLECTION_SCORED, SPECIFIC, tmpRoot, } from "../narrative-harness.js";
const ENV = "runtime facts: node 22, linux";
const roots = [];
afterEach(() => {
    for (const root of roots.splice(0)) {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
describe("RF-NARR-REG-C8: a degraded [SITUATION] is named in [LEARNING]", () => {
    it("RF-NARR-REG-C8: no sub-LLM means the situation fallback (state: null) is reported as degraded", async () => {
        const root = tmpRoot("polyrepl-degraded-situation-");
        roots.push(root);
        rememberLearningActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        // No llmQuery at all: the situation has no model and MUST degrade to the
        // deterministic fallback, whose state is `null` (not `undefined`).
        const result = await runLearnerPipeline(baseInput(root, clock.clock, timers, { envBody: ENV }));
        // The section really is the fallback, not an LLM body.
        expect(result.situationSection).toBeTypeOf("string");
        expect(result.situationSection).toContain("node 22");
        // ... and the pipeline says so, instead of reporting a healthy learner.
        expect(result.learningSections.learning).toBeTypeOf("string");
        expect(result.learningSections.learning ?? "").toContain("situation degraded");
    });
    it("RF-NARR-REG-C8: an LLM-backed situation leaves the degradation note out", async () => {
        const root = tmpRoot("polyrepl-healthy-situation-");
        roots.push(root);
        rememberLearningActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeFakeQuery(clock.clock);
        fake.canned.set("specific", SPECIFIC);
        fake.canned.set("reflection", REFLECTION_SCORED);
        fake.canned.set("situation", "- the agent is running a Lua REPL on linux");
        const result = await runLearnerPipeline(baseInput(root, clock.clock, timers, { llmQuery: fake.query, envBody: ENV }));
        expect(result.learningSections.learning ?? "").not.toContain("situation degraded");
    });
});
