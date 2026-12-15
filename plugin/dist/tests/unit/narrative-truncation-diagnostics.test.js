// tests/unit/narrative-truncation-diagnostics.test.ts
//
// RF-NARR-TRUNC-01..04: a degraded narrative call must SAY WHY.
//
// Root cause (2026-11-10): the journal recorded {"event":"situation",
// "llmUsed":true} for a response that carried no answer at all — the provider
// had truncated inside the reasoning phase. Nothing in the journal distinguished
// "the provider failed" from "the provider answered with no text", so three
// repair attempts chased the symptom instead of the cause.
//
// Contract pinned here:
//   RF-NARR-TRUNC-01  the [SITUATION] notice names the reasoning-only cause;
//   RF-NARR-TRUNC-02  the [CONTEXT] notice names the reasoning-only cause;
//   RF-NARR-TRUNC-03  the journal carries the cause of the degradation;
//   RF-NARR-TRUNC-04  a provider FAILURE is not reported as a reasoning-only
//                     answer (the causes stay distinguishable).
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { rmrf } from "../helpers/tmpdir.js";
import { generateSituation } from "../../src/repl/situation.js";
import { generateContext } from "../../src/repl/context.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { runLearnerPipeline } from "../../src/repl/learner-pipeline.js";
import { baseInput, makeClock, makeTimers, tmpRoot, } from "./narrative-harness.js";
const MARKER = "[non-text-fallback]";
const REASONING_ONLY = MARKER +
    "\nWe need answer in Portuguese BR, plain prose only, no lists, at most 2000 chars. " +
    "Active REPL language: js. Turn outcome: the script succeeded.";
describe("RF-NARR-TRUNC-01/02: the degradation notice names the cause", () => {
    it("RF-NARR-TRUNC-01: the [SITUATION] notice names the reasoning-only cause", async () => {
        const res = await generateSituation({ envBody: "lang=js node=22", language: "js" }, async () => REASONING_ONLY, "pt-br");
        expect(res.state).toBeNull();
        expect((res.notice ?? "").toLowerCase()).toContain("reasoning");
    });
    it("RF-NARR-TRUNC-02: the [CONTEXT] notice names the reasoning-only cause", async () => {
        const res = await generateContext({ input: "x = 1", output: "1", ok: true, durationMs: 5 }, null, async () => REASONING_ONLY, () => new Date(), "js");
        expect(res.state).toBeNull();
        expect((res.notice ?? "").toLowerCase()).toContain("reasoning");
    });
    it("RF-NARR-TRUNC-04: a provider failure is not reported as a reasoning-only answer", async () => {
        const res = await generateSituation({ envBody: "lang=js node=22", language: "js" }, async () => {
            throw new Error("PROVIDER_ERROR: upstream 429");
        }, "pt-br");
        expect(res.state).toBeNull();
        expect((res.notice ?? "").toLowerCase()).not.toContain("reasoning");
        expect(res.notice ?? "").toContain("429");
    });
});
describe("RF-NARR-TRUNC-03: the journal carries the cause", () => {
    it("RF-NARR-TRUNC-03: a degraded turn journals why the section has no model answer", async () => {
        const tmp = tmpRoot("narr-trunc-");
        try {
            rememberLearningActive(true, tmp);
            const c = makeClock();
            const timers = makeTimers();
            await runLearnerPipeline(baseInput(tmp, c.clock, timers, {
                llmQuery: async () => REASONING_ONLY,
                envBody: "runtime facts: node 22",
                learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
                recommendChannel: { request: async () => ({ ok: true, result: {} }) },
            }));
            const journal = fs.readFileSync(`${tmp}/.agent/events.log`, "utf8");
            expect(journal).toContain("reasoning");
            expect(journal).not.toContain(MARKER);
        }
        finally {
            rmrf(tmp, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
});
