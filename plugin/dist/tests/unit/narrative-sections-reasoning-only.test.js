// RF-220 + RF-2012 + RF-174: the three sub-LLM narrative sections must never
// publish the model's REASONING as if it were the answer.
//
// Root cause (2026-11-10): when the narrative sub-LLM runs in reasoning-only mode the
// provider returns content:null and the reasoning arrives through
// extractAssistantText, prefixed with THINKING_ONLY_MARKER ("[non-text-fallback]").
// [SITUATION]/[CONTEXT] published that deliberation verbatim (it echoes the prompt)
// and [REFLECTION] produced no scored reinforcement line at all.
//
// Contract pinned here:
//   * the marker never reaches an envelope section;
//   * the documented degradation notice fires instead;
//   * [REFLECTION] still carries exactly one scored [reinforcement] (RF-174).
import { describe, expect, it } from "vitest";
import { generateSituation, normalizeSituation } from "../../src/repl/situation.js";
import { generateContext } from "../../src/repl/context.js";
import { generateReflection } from "../../src/repl/reflection.js";
const MARKER = "[non-text-fallback]";
const REASONING = MARKER +
    "\nWe need answer in Portuguese BR, plain prose only, no lists, at most 2000 chars. " +
    "Active REPL language: js. Turn outcome: the script succeeded.";
const SITUATION_EVIDENCE = { envBody: "lang=js node=22", language: "js" };
const ACTION = { input: "x = 1", output: "1", ok: true, durationMs: 5 };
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
describe("RF-220/RF-2012: narrative sections reject reasoning-only answers", () => {
    it("RF-2012: normalizeSituation yields '' for a reasoning-only body", () => {
        expect(normalizeSituation(REASONING)).toBe("");
        // Positive control: plain prose still survives.
        expect(normalizeSituation("The repo is dirty; blocker is the flaky test")).toContain("blocker");
    });
    it("RF-2012: [SITUATION] degrades to its documented notice and leaks no reasoning", async () => {
        const res = await generateSituation(SITUATION_EVIDENCE, async () => REASONING, "pt-br");
        expect(res.state).toBeNull();
        const notice = res.notice ?? "";
        expect(notice).toContain("situation unavailable");
        expect(notice).not.toContain(MARKER);
        expect(notice).not.toContain("We need answer");
    });
    it("RF-75: [CONTEXT] refuses a reasoning-only answer (no state, no marker leak)", async () => {
        const res = await generateContext(ACTION, null, async () => REASONING, () => new Date(), "js");
        expect(res.state).toBeNull();
        expect(res.llmUsed).toBe(false);
        const notice = res.notice ?? "";
        expect(notice).not.toContain(MARKER);
        expect(notice).not.toContain("We need answer");
    });
    it("RF-174: [REFLECTION] degrades AND still carries exactly one scored reinforcement", async () => {
        const res = await generateReflection(REFLECTION_INPUT, async () => REASONING, "js");
        expect(res.llmUsed).toBe(false);
        expect(res.analysis).not.toContain(MARKER);
        expect(res.analysis).not.toContain("We need answer");
        expect(res.analysis.match(/\[reinforcement\]/g) ?? []).toHaveLength(1);
        expect(res.analysis).toMatch(/\[score:\s*[+-]?\d+\]/);
    });
});
