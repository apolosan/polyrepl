// tests/unit/repl/reflection-verdict-continuation.test.ts
//
// RF-NARR-ENUM-03 (user amendment 2026-11-11, supersedes the "verdict restarts at 1"
// clause of RF-NARR-ENUM-01): the [reinforcement]/[reforco] verdict CONTINUES the
// 5W2H enumeration. A body whose last prose axis is `7. [simplificar]` publishes the
// verdict as `8. [reforco]`, never `1. [reforco]`.
import { describe, expect, it } from "vitest";
import { generateReflectionStageA, generateReflectionStageB, mergeReflectionStages, } from "../../../src/repl/reflection-stages.js";
import { formatReflection } from "../../../src/repl/reflection.js";
const INPUT = {
    input: 'print("hello")',
    output: "hello",
    ok: true,
    stateKeys: [],
    durationMs: 12,
    scriptBytes: 14,
    outputBytes: 5,
    dumpOk: true,
};
const PT_AXES = ["o que", "quem", "quando", "onde", "por que", "como", "quanto", "simplificar", "proibicao"];
const EN_AXES = ["what", "who", "when", "where", "why", "how", "how_much", "simplify", "prohibition"];
const numberedLines = (body) => body.split("\n").filter((l) => /^\d+\.\s/.test(l));
const numbers = (body) => numberedLines(body).map((l) => Number(/^(\d+)\./.exec(l)[1]));
async function merged(prose, verdict, locale) {
    const a = await generateReflectionStageA(INPUT, async () => prose, "lua", locale);
    const b = await generateReflectionStageB(INPUT, async () => verdict, "lua", locale);
    return formatReflection(mergeReflectionStages(a, b, INPUT, locale));
}
describe("RF-NARR-ENUM-03: the verdict continues the 5W2H enumeration", () => {
    it("RF-NARR-ENUM-03: seven pt-br axes ending in [simplificar] publish the verdict as item 8", async () => {
        const prose = ["o que", "quem", "onde", "por que", "como", "quanto", "simplificar"]
            .map((m, i) => `${i + 1}. [${m}] pergunta ${i + 1}?`)
            .join("\n");
        const body = await merged(prose, "1. [reforco] Sondagem limpa. [score: +8]", "pt-br");
        expect(numbers(body)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(numberedLines(body).at(-2)).toMatch(/^7\. \[simplificar\] /);
        expect(numberedLines(body).at(-1)).toBe("8. [reforco] Sondagem limpa. [score: +8]");
    });
    it.each([1, 2, 5, 9])("RF-NARR-ENUM-03: %i prose axes → verdict numbered N+1, list strictly consecutive", async (n) => {
        const prose = EN_AXES.slice(0, n).map((m) => `1. [${m}] q?`).join("\n");
        const body = await merged(prose, "1. [reinforcement] ok [score: +4]");
        expect(numbers(body)).toEqual(Array.from({ length: n + 1 }, (_, i) => i + 1));
        expect(numberedLines(body).at(-1)).toMatch(new RegExp(`^${n + 1}\\. \\[reinforcement\\] ok \\[score: \\+4\\]$`));
    });
    it.each([
        ["model numbered the verdict 7", "7. [reforco] bom [score: +6]"],
        ["model omitted the number", "[reforco] bom [score: +6]"],
        ["bare scored line without marker", "3. bom [score: +6]"],
    ])("RF-NARR-ENUM-03: %s → still published as the next item exactly once", async (_label, verdict) => {
        const prose = PT_AXES.slice(0, 3).map((m) => `1. [${m}] q?`).join("\n");
        const body = await merged(prose, verdict, "pt-br");
        expect(numbers(body)).toEqual([1, 2, 3, 4]);
        expect(numberedLines(body).at(-1)).toBe("4. [reforco] bom [score: +6]");
        expect(body.match(/\[reforco\]/g)).toHaveLength(1);
    });
    it("RF-NARR-ENUM-03: an out-of-range score is clamped AND renumbered", async () => {
        const prose = EN_AXES.slice(0, 2).map((m) => `1. [${m}] q?`).join("\n");
        const body = await merged(prose, "1. [reinforcement] wild [score:+99]");
        expect(numberedLines(body).at(-1)).toMatch(/^3\. \[reinforcement\] wild \[score:\+10\]$/);
        expect(body).not.toContain("+99");
    });
    it("RF-NARR-ENUM-03: a degraded stage B adds no numbered item and leaves the prose numbering intact", async () => {
        const a = await generateReflectionStageA(INPUT, async () => "1. [what] a?\n2. [why] b?", "lua");
        const body = formatReflection(mergeReflectionStages(a, { llmUsed: false, cause: "budget" }, INPUT));
        expect(numbers(body)).toEqual([1, 2]);
    });
    it("RF-NARR-ENUM-02 (preserved): a degraded stage A still yields the verdict as item 1", async () => {
        const a = await generateReflectionStageA(INPUT, undefined, "lua", "pt-br");
        const b = await generateReflectionStageB(INPUT, async () => "5. [reforco] limpa [score: +5]", "lua", "pt-br");
        const body = formatReflection(mergeReflectionStages(a, b, INPUT, "pt-br"));
        expect(numbers(body)).toEqual([1]);
        expect(body).toMatch(/^1\. \[reforco\] limpa \[score: \+5\]$/m);
    });
});
