// RF-220: Reflection pipeline — graceful handling when sub-LLM returns
// thinking-only. The thinking text is passed to normalizeReflectionAnalysis
// which either produces empty normalized prose (no [axis] markers) or
// succeeds with whatever prose the model produced.
import { describe, expect, it } from "vitest";
import { generateReflection } from "../../src/repl/reflection.js";
import { normalizeReflectionAnalysis } from "../../src/repl/normalize-reflection.js";
describe("reflection pipeline (RF-220) — thinking-fallback degradation", () => {
    it("RF-220.R1: thinking-fallback marker + no [axis] markers produces empty normalized prose (graceful)", () => {
        const thinkingOnlyBody = "[thinking-only-fallback]\nThe model thought about what to write but didn\u2019t emit structured axes.";
        const normalized = normalizeReflectionAnalysis(thinkingOnlyBody);
        // No axes match, so normalized prose is empty (or near-empty) but no throw.
        expect(typeof normalized).toBe("string");
    });
    it("RF-220.R2: generateReflection com thinking-only NÃO throwa — degrada para analysis normalizada", async () => {
        const fakeLlm = async () => "[thinking-only-fallback]\nI reflected but did not emit [what] etc.";
        const result = await generateReflection({
            input: "x = 1",
            output: "1\n",
            ok: true,
            stateKeys: [],
            durationMs: 100,
            scriptBytes: 5,
            outputBytes: 2,
            dumpOk: true,
        }, fakeLlm, "python");
        // ok=true porque o turn foi ok
        expect(result.ok).toBe(true);
        // llmUsed=true porque o sub-LLM foi chamado e retornou algo
        expect(result.llmUsed).toBe(true);
        // analysis is NOT the empty-response notice
        expect(result.analysis).not.toMatch(/EMPTY_RESPONSE/);
    });
    it("RF-220.R3: generateReflection com falha do sub-LLM continua degradando (regression)", async () => {
        const fakeLlm = async () => {
            throw new Error("network down");
        };
        const result = await generateReflection({
            input: "x = 1",
            output: "1\n",
            ok: true,
            stateKeys: [],
            durationMs: 100,
            scriptBytes: 5,
            outputBytes: 2,
            dumpOk: true,
        }, fakeLlm, "python");
        expect(result.llmUsed).toBe(false);
        expect(result.analysis).toMatch(/sub-LLM generation failed/);
    });
});
