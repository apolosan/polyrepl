// RF-220: Context pipeline — graceful handling when sub-LLM returns
// thinking-only. The thinking text becomes the specific context (possibly
// noisy); the merge with previous general can still proceed.
import { describe, expect, it } from "vitest";
import { generateContext, CONTEXT_CAP } from "../../src/repl/context.js";
describe("context pipeline (RF-220) — thinking-fallback degradation", () => {
    it("RF-220.CX1: generateContext com thinking-only NÃO throwa — thinking vira specific", async () => {
        const fakeLlm = async () => "[thinking-only-fallback]\nThe model thought about the action but produced no clear context.";
        const result = await generateContext({
            input: "x = 1",
            output: "1\n",
            ok: true,
            durationMs: 100,
        }, null, fakeLlm);
        expect(result.llmUsed).toBe(true);
        expect(result.state).not.toBeNull();
        // The specific field carries the thinking content (potentially noisy but present).
        expect(result.state.specific.length).toBeGreaterThan(0);
    });
    it("RF-220.CX2: generateContext com thinking-only + previous general → merge tenta acontecer", async () => {
        let callCount = 0;
        const fakeLlm = async () => {
            callCount++;
            if (callCount === 1) {
                // First call: specific context
                return "[thinking-only-fallback]\nThinking about the new action.";
            }
            else {
                // Second call: merge attempt — model can return anything
                return "merged context body from thinking-fallback";
            }
        };
        const result = await generateContext({
            input: "x = 1",
            output: "1\n",
            ok: true,
            durationMs: 100,
        }, { general: "previous session context", turn: 1 }, fakeLlm);
        expect(result.llmUsed).toBe(true);
        expect(result.merged).toBe(true);
        // CONTEXT_CAP still applies (silent slice).
        expect(result.state.general.length).toBeLessThanOrEqual(CONTEXT_CAP);
    });
});
