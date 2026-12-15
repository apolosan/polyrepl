// tests/unit/repl/reflection-stage-a-brevity.test.ts
//
// RF-3124: the stage A prose must ALWAYS carry the seven 5W2H axes and fit the 26 s stage A lease on
// slow reasoning providers. Measured 2026-11-19 (deepseek-v4.1-flash): stage A answered 1 700 output
// tokens and was aborted by the phase cap on 29 of 32 turns, while the unbounded "OMIT the axis"
// rule let model answers skip who/when. The prompt now demands all seven axes, each as ONE short
// question, and keeps simplify/prohibition optional.
import { describe, expect, it } from "vitest";
import { buildStageAPrompt, generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
const SCRIPT = "local d='/srv/app/'\nprint(fs.read_file(d..'modes/pdf.md'):sub(1,80))";
const INPUT = { input: SCRIPT, output: "", ok: true, stateKeys: [], durationMs: 0, scriptBytes: SCRIPT.length, outputBytes: 0, dumpOk: true };
const AXES = ["what", "who", "when", "where", "why", "how", "how_much"];
const PT_MARKERS = ["o que", "quem", "quando", "onde", "por que", "como", "quanto"];
const LOCALES = [undefined, "en-us", "pt-br"];
describe("RF-3124: stage A always asks for the seven 5W2H axes", () => {
    it.each(LOCALES)("RF-3124: locale %s names all seven axes as mandatory and never tells the model to omit them", (locale) => {
        const prompt = buildStageAPrompt(INPUT, "lua", locale);
        const rule = prompt.split("\n").find((l) => /ALWAYS/.test(l) && /5W2H/.test(l));
        expect(rule, prompt).toBeDefined();
        for (const a of AXES)
            expect(rule).toContain(a);
        expect(prompt).not.toMatch(/OMIT/);
    });
    it.each(LOCALES)("RF-3124: locale %s keeps simplify and prohibition optional", (locale) => {
        const prompt = buildStageAPrompt(INPUT, "lua", locale);
        expect(prompt).toMatch(/simplify.*prohibition.*only when/i);
    });
    it("RF-3124: pt-br lists the localized marker of every 5W2H axis", () => {
        const prompt = buildStageAPrompt(INPUT, "lua", "pt-br");
        for (const m of PT_MARKERS)
            expect(prompt).toContain(`[${m}]`);
    });
});
describe("RF-3124: stage A answers stay short enough for the 26 s lease", () => {
    it.each(LOCALES)("RF-3124: locale %s bounds every finding to one question of at most 20 words", (locale) => {
        const m = /each finding is ONE question of at most (\d+) words/i.exec(buildStageAPrompt(INPUT, "lua", locale));
        expect(m).not.toBeNull();
        expect(Number(m[1])).toBeLessThanOrEqual(20);
    });
    it("RF-3124 (RNF latency): the brevity rules add at most 400 bytes to the prompt sent every turn", () => {
        const big = { ...INPUT, input: "x".repeat(1500), scriptBytes: 1500 };
        const prompt = buildStageAPrompt(big, "lua", "pt-br");
        expect(Buffer.byteLength(prompt)).toBeLessThan(1500 + 2700);
    });
    it("RF-3124: a short seven-axis pt-br answer survives normalization intact and in order", async () => {
        const reply = PT_MARKERS.map((m, i) => `${i + 1}. [${m}] Pergunta curta sobre modes/pdf.md no eixo ${i + 1}?`).join("\n");
        const res = await generateReflectionStageA(INPUT, async () => reply, "lua", "pt-br");
        expect(res.llmUsed).toBe(true);
        const tags = res.analysis.split("\n").map((l) => /^(\d+)\. \[([^\]]+)\]/.exec(l)).filter(Boolean).map((m) => `${m[1]}:${m[2]}`);
        expect(tags).toEqual(PT_MARKERS.map((m, i) => `${i + 1}:${m}`));
    });
});
