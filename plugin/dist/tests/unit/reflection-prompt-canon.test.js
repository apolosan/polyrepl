// tests/unit/reflection-prompt-canon.test.ts
//
// RF-170.canon (GENERATOR side): the reflection-prompt embedded in
// src/repl/reflection.ts must instruct the sub-LLM to emit subsections in
// the canonical order with an at-most-once uniqueness rule.
//
// Background (cycle 2026-08-29, second iteration):
//
//   The previous RF-170 fix only touched the PARSER side
//   (src/repl/consume-reflection.ts). The OUTPUT generator
//   (src/repl/reflection.ts) still embedded an axes list in WRONG order
//   and without a uniqueness rule, so the sub-LLM followed the prompt and
//   emitted out-of-order / repeating findings. The user's recurring
//   "[REFLECTION] out of order and repeating" complaint was therefore
//   root-caused to the generator layer, not the parser.
//
//   The CANONICAL order (RF-172 — user decision 2026-08-29, supersedes the
//   RF-170.canon axis order) is the 5W2H sequence:
//     [what] [who] [when] [where] [why] [how] [how_much]
//     [simplify] [prohibition] [reinforcement]
//
// These tests pin the generator by capturing the prompt the sub-LLM would
// receive (via a mock llmQuery) and asserting its content directly.
import { describe, expect, it } from "vitest";
import { generateReflection } from "../../src/repl/reflection.js";
const SAMPLE_INPUT = {
    input: "print('hello world')",
    output: "hello world",
    ok: true,
    stateKeys: ["a", "b"],
    prevStateKeys: ["a"],
    durationMs: 100,
    scriptBytes: 24,
    outputBytes: 12,
    truncated: false,
    dumpOk: true,
};
// The canonical axis sequence per RF-170.canon + AGENTS.md section 10.
const CANONICAL_AXES = [
    "what",
    "who",
    "when",
    "where",
    "why",
    "how",
    "how_much",
    "simplify",
    "prohibition",
    "reinforcement",
];
async function capturePrompt() {
    let captured = "";
    const mockLlm = async (prompt) => {
        captured = prompt;
        return "1. [what] sample";
    };
    await generateReflection(SAMPLE_INPUT, mockLlm, "lua");
    return captured;
}
describe("RF-170.canon (generator): reflection prompt embeds canonical axis order", () => {
    it("RF-170.canon.1: prompt contains the canonical axis sequence in the exact declared order", async () => {
        const prompt = await capturePrompt();
        // Find each axis in the prompt and check the relative order.
        // We use the FIRST occurrence of each axis to avoid "when" appearing
        // inside a "how_much" mention.
        // Extract the axis list substring: from the first canonical axis
        // to the final "." that closes the sentence. This isolates the list
        // from earlier prose words like "where relevant" that share an axis
        // name and would otherwise produce false-positive matches.
        const firstAxis = new RegExp(`\\b${CANONICAL_AXES[0]}\\b`);
        const firstMatch = firstAxis.exec(prompt);
        expect(firstMatch, `first canonical axis "${CANONICAL_AXES[0]}" missing from prompt`).not.toBeNull();
        const tail = prompt.slice(firstMatch.index);
        // The list ends at the sentence-final ".". Find the rightmost "." in tail.
        const endDot = tail.indexOf(".");
        const listStr = endDot >= 0 ? tail.slice(0, endDot) : tail;
        // Within the list, axes are comma-separated. Build positions relative
        // to listStr.
        const positions = CANONICAL_AXES.map((axis) => {
            const m = new RegExp(`\\b${axis}\\b`).exec(listStr);
            return m ? m.index : -1;
        });
        // Every canonical axis must be present.
        for (let i = 0; i < CANONICAL_AXES.length; i++) {
            expect(positions[i], `axis "${CANONICAL_AXES[i]}" missing from prompt`).toBeGreaterThanOrEqual(0);
        }
        // Axes must appear in strictly increasing order.
        for (let i = 1; i < positions.length; i++) {
            expect(positions[i], `axis "${CANONICAL_AXES[i]}" must come AFTER "${CANONICAL_AXES[i - 1]}"`).toBeGreaterThan(positions[i - 1]);
        }
    });
    it("RF-170.canon.2: prompt contains an at-most-once uniqueness rule for each axis", async () => {
        const prompt = await capturePrompt();
        // The rule must be visible in the prompt. We accept any phrasing that
        // makes the uniqueness contract explicit: "at most once", "each ... at
        // most once", "no duplicates", "each ... once", "unique".
        const lower = prompt.toLowerCase();
        const hasUniqueness = /at\s+most\s+once/.test(lower) ||
            /no\s+duplicate/.test(lower) ||
            /each\s+\[?[a-z_]+\]?\s+(?:at\s+most\s+)?once/.test(lower) ||
            /\bonce\s+per\s+axis\b/.test(lower) ||
            /\bunique\b/.test(lower);
        expect(hasUniqueness, `prompt must include an explicit uniqueness rule (e.g. "at most once"); got:\n${prompt}`).toBe(true);
    });
    it("RF-170.canon.3: reinforcement is the LAST canonical axis in the prompt", async () => {
        const prompt = await capturePrompt();
        // The first matching position of "reinforcement" must come AFTER the
        // first matching position of every other canonical axis.
        // Same listStr extraction: "reinforcement" must be the LAST axis in
        // the axes list (matched at a position greater than every other axis).
        const firstAxis2 = new RegExp(`\\b${CANONICAL_AXES[0]}\\b`);
        const firstMatch2 = firstAxis2.exec(prompt);
        expect(firstMatch2, "axes list missing").not.toBeNull();
        const tail2 = prompt.slice(firstMatch2.index);
        const endDot2 = tail2.indexOf(".");
        const listStr2 = endDot2 >= 0 ? tail2.slice(0, endDot2) : tail2;
        const reMent = new RegExp(`\\breinforcement\\b`).exec(listStr2);
        expect(reMent, `"reinforcement" missing from axes list`).not.toBeNull();
        const mentPos = reMent.index;
        for (const axis of CANONICAL_AXES) {
            if (axis === "reinforcement")
                continue;
            const m = new RegExp(`\\b${axis}\\b`).exec(listStr2);
            if (!m)
                continue;
            expect(m.index, `"${axis}" must appear before "reinforcement" in the prompt`).toBeLessThan(mentPos);
        }
    });
    it("RF-170.canon.4: prompt does NOT contain the old wrong-order axes list", async () => {
        const prompt = await capturePrompt();
        // The previous (buggy) axes line was:
        //   "reinforcement (score -10..+10 with justification), what, who,
        //    when, where, why, how, how_much, prohibition, simplify"
        // We assert that exact subsequence is absent. Note: any single
        // missing comma or reordering would already break the match.
        const oldAxesSubstr = "reinforcement (score -10..+10 with justification), what, who, when, where, why, how, how_much, prohibition, simplify";
        expect(prompt).not.toContain(oldAxesSubstr);
    });
});
