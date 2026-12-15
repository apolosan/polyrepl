// tests/unit/repl/reflection-tolerant-parsing.test.ts
//
// RF-3115 (I2 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): a model that answers the 5W2H content in a
// slightly different SHAPE than "N. [axis] text" — markdown emphasis, other list markers, "Axis:"
// headings, spelled-out multi-word axes — still publishes its prose, and a verdict written as
// "Score: 7" / "[score: +7/10]" still yields the model's score. Only the shape is tolerated: an answer
// with no recognizable axis or no score still degrades (nothing is invented, RF-NARR-SCORE-01).
import { describe, expect, it } from "vitest";
import { normalizeReflectionAnalysis } from "../../../src/repl/normalize-reflection.js";
import { generateReflectionStageA, generateReflectionStageB } from "../../../src/repl/reflection-stages.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
const EVIDENCE = { input: "fs.readFileSync('a.txt')", output: "ok", ok: true, stateKeys: [], durationMs: 4, scriptBytes: 24, outputBytes: 2, dumpOk: true };
const stageA = (raw, locale) => generateReflectionStageA(EVIDENCE, () => Promise.resolve(raw), "js", locale);
const stageB = (raw, locale) => generateReflectionStageB(EVIDENCE, () => Promise.resolve(raw), "js", locale);
const PROSE_SHAPES = [
    ["canonical", "1. [what] Which file is read?\n2. [why] Why a.txt?"],
    ["bold marker", "1. **[what]** Which file is read?\n2. **[why]** Why a.txt?"],
    ["bold inside brackets", "1. [**what**] Which file is read?\n2. [**why**] Why a.txt?"],
    ["closing paren numbering", "1) [what] Which file is read?\n2) [why] Why a.txt?"],
    ["dash bullets", "- [what] Which file is read?\n- [why] Why a.txt?"],
    ["star bullets", "* [what] Which file is read?\n* [why] Why a.txt?"],
    ["unicode bullets", "• [what] Which file is read?\n• [why] Why a.txt?"],
    ["Axis: headings", "What: Which file is read?\nWhy: Why a.txt?"],
    ["bold Axis: headings", "1. **What:** Which file is read?\n2. **Why:** Why a.txt?"],
    ["markdown heading markers", "### [what] Which file is read?\n### [why] Why a.txt?"],
    ["fenced answer", "```\n1. [what] Which file is read?\n2. [why] Why a.txt?\n```"],
    ["preamble then findings", "Here is the reflection:\n1. [what] Which file is read?\n2. [why] Why a.txt?"],
];
describe("RF-3115 tolerant prose parsing", () => {
    it.each(PROSE_SHAPES)("RF-3115: %s publishes both findings in canonical form", async (_label, raw) => {
        const out = await stageA(raw);
        expect(out.llmUsed, out.analysis).toBe(true);
        expect(out.analysis).toMatch(/^1\. \[what\] Which file is read\?$/m);
        expect(out.analysis).toMatch(/^2\. \[why\] Why a\.txt\?$/m);
    });
    it.each([["how much", "how_much"], ["how-much", "how_much"], ["How Much", "how_much"]])("RF-3115: the multi-word axis spelled %s resolves to %s", (spelled) => {
        const out = normalizeReflectionAnalysis(`1. [${spelled}] How many reads happen?`);
        // Recognized as the how_much axis: it is finding 1, ahead of the (synthesized) reinforcement.
        expect(out).toMatch(/^1\. \[how[ _-]?much\] How many reads happen\?$/im);
    });
    it("RF-3115: localized pt-br markers with bold still resolve", async () => {
        const out = await stageA("1. **[o que]** Qual arquivo é lido?\n2. **[por que]** Por que a.txt?", "pt-br");
        expect(out.llmUsed).toBe(true);
        expect(out.analysis).toMatch(/\[o que\] Qual arquivo é lido\?/);
    });
    it("RF-3115: an answer with no recognizable axis still degrades (nothing invented)", async () => {
        const out = await stageA("The script reads a file and prints ok. Nothing else to say.");
        expect(out.llmUsed).toBe(false);
        expect(out.cause).toBe("provider");
    });
    it("RF-173 (regression): a duplicated axis keeps the first finding and drops the duplicate's continuation", () => {
        const out = normalizeReflectionAnalysis("1. **[what]** first\n2. [what] second\n   continued");
        expect(out).toContain("[what] first");
        expect(out).not.toContain("second");
        expect(out).not.toContain("continued");
    });
    it("RF-205 (regression): prose text that merely mentions a colon is NOT mistaken for an axis heading", () => {
        const out = normalizeReflectionAnalysis("1. [what] Which file?\nNote: this line continues the what finding");
        expect(out).toMatch(/\[what\] Which file\? Note: this line continues the what finding/);
    });
});
const VERDICT_SHAPES = [
    ["canonical", "1. [reinforcement] Read succeeded. [score:+7]", 7],
    ["spaced canonical", "1. [reinforcement] Read succeeded. [score: +7]", 7],
    ["bold marker", "**[reinforcement]** Read succeeded. [score:+7]", 7],
    ["over ten", "[reinforcement] Read succeeded. [score: +7/10]", 7],
    ["Score: N", "[reinforcement] Read succeeded. Score: 7", 7],
    ["bold Score", "[reinforcement] Read succeeded. **Score:** -3", -3],
    ["Score = N", "Reinforcement: Read succeeded. Score = +4", 4],
    ["only a scored line", "Read succeeded and output matched. [score:+6]", 6],
    ["score: N/10 with no marker", "The read worked. score: 8/10", 8],
];
describe("RF-3115 tolerant verdict parsing", () => {
    it.each(VERDICT_SHAPES)("RF-3115: %s yields the model score in canonical form", async (_label, raw, score) => {
        const out = await stageB(raw);
        expect(out.llmUsed, String(out.reinforcementLine)).toBe(true);
        expect(out.reinforcementLine).toMatch(/\[reinforcement\]/);
        expect(parseReinforcementScore(out.reinforcementLine)).toBe(score);
    });
    it("RF-3115: the pt-br verdict keeps the localized marker", async () => {
        const out = await stageB("**[reforço]** A leitura funcionou. Score: 5", "pt-br");
        expect(out.llmUsed).toBe(true);
        expect(parseReinforcementScore(out.reinforcementLine)).toBe(5);
    });
    it.each([
        ["no number at all", "[reinforcement] Read succeeded."],
        ["a bare number with no score keyword", "[reinforcement] Read 7 files successfully."],
        ["a ratio with no score keyword", "[reinforcement] 3/10 tests passed."],
    ])("RF-NARR-SCORE-01: %s never yields a score", async (_label, raw) => {
        const out = await stageB(raw);
        expect(out.llmUsed).toBe(false);
        expect(out.reinforcementLine).toBeUndefined();
    });
    it("RF-NARR-SCORE-01 (regression): an out-of-range score is clamped, never dropped or inflated", async () => {
        const out = await stageB("[reinforcement] Perfect run. [score:+42]");
        expect(parseReinforcementScore(out.reinforcementLine)).toBe(10);
    });
});
