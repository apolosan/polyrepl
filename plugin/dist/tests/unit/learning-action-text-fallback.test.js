// RF-2001/RF-2004/RF-2020: the recorded ACTION narrative must be a REAL per-turn
// narrative. `universes.write` is content-addressed (blake2b(kind + "\0" + text)) and
// uses INSERT OR REPLACE, so an empty or constant action text collapses every such turn
// into ONE action row — the reported "1319 acoes vs 1418 ambientes" divergence.
//
// Evidence (2026-10-06, .agent/learning/learning.sqlite): 1418 turns → 1418
// environments/pairs, 1319 actions; one action_id concentrated 95 pairs and exactly one
// action body was EMPTY (the JS surface used to send actionText = "").
import { describe, expect, it } from "vitest";
import { ACTION_SCRIPT_CAP, actionTextForTurn } from "../../src/repl/learning-v3.js";
const SCRIPT_A = "console.log('a')";
const SCRIPT_B = "const fs = await import('node:fs'); fs.readdirSync('.')";
describe("actionTextForTurn — content-addressed collapse guard", () => {
    it("RF-2004: a real context narrative is recorded verbatim", () => {
        const narrative = "O agente corrigiu o parser e rodou a suíte relevante.";
        expect(actionTextForTurn(narrative, SCRIPT_A)).toBe(narrative);
    });
    it.each([["undefined", undefined], ["null", null], ["empty", ""], ["blank", "   \n  "]])("RF-2001: %s context falls back to the executed script, never to an empty action", (_label, value) => {
        const text = actionTextForTurn(value, SCRIPT_A);
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).toContain("console.log");
    });
    it("RF-2001: a degradation notice is NOT an action narrative", () => {
        const notice = "(context unavailable — sub-LLM not active this turn)";
        const text = actionTextForTurn(notice, SCRIPT_A);
        expect(text).not.toContain("context unavailable");
        expect(text).toContain("console.log");
    });
    it("RF-2020: distinct turns without a context produce DISTINCT action texts", () => {
        const first = actionTextForTurn(undefined, SCRIPT_A);
        const second = actionTextForTurn(undefined, SCRIPT_B);
        expect(first).not.toBe(second);
    });
    it("RF-2020: an identical script keeps the same text (content-addressed idempotency)", () => {
        expect(actionTextForTurn(undefined, SCRIPT_A)).toBe(actionTextForTurn(undefined, SCRIPT_A));
    });
    it("RNF-22: the fallback is whitespace-normalised and bounded", () => {
        const noisy = "line one\n\n   line two\t\tline three";
        const text = actionTextForTurn(undefined, noisy);
        expect(text).not.toContain("\n");
        expect(text).not.toContain("\t");
        const huge = "x".repeat(5000);
        expect(actionTextForTurn(undefined, huge).length).toBeLessThanOrEqual(ACTION_SCRIPT_CAP + 40);
    });
    it("RF-2001: an empty script yields an empty text (the writer must reject, never coerce)", () => {
        expect(actionTextForTurn(undefined, "")).toBe("");
        expect(actionTextForTurn("   ", "   ")).toBe("");
    });
});
