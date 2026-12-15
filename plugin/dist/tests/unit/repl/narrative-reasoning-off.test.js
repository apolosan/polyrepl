// tests/unit/repl/narrative-reasoning-off.test.ts
//
// RF-3110 (owner decision 2026-11-16, amends RF-NARR-BUDGET-02 / RF-NARR-LADDER-02): EVERY narrative
// sub-LLM call ([CONTEXT], [SITUATION], [REFLECTION] stage A and stage B) asks for its answer with the
// reasoning OFF from the FIRST attempt. The journal showed reasoning eating 40–90% of the output on
// every measured model while the sections only reformat evidence. End to end: ladder -> backend ->
// the options actually put on the wire, in each API's own vocabulary.
import { describe, expect, it } from "vitest";
import { createHostRegistryBackend } from "../../../src/rlm/backend.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { MIN_ANSWER_TOKENS, NARRATIVE_RUNG_NO_THINKING, NARRATIVE_THINKING_TOKENS, narrativeRungNoThinking, } from "../../../src/repl/narrative-budget.js";
/** A registry that records the wire options and answers with prose. */
function recordingRegistry() {
    const sent = [];
    return {
        sent,
        complete: async (_model, _ctx, options) => {
            sent.push({ ...options });
            return {
                role: "assistant",
                content: [{ type: "text", text: "1. [what] Which file does the script read?" }],
                stopReason: "stop",
                usage: { input: 10, output: 12 },
            };
        },
    };
}
function queryOver(model) {
    const registry = recordingRegistry();
    const backend = createHostRegistryBackend(registry, model);
    const rlm = { llmQuery: (p, o) => backend.complete(p, o) };
    // Production shape (learner-pipeline): the narrative query still CARRIES a thinking budget.
    const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: NARRATIVE_THINKING_TOKENS });
    return { registry, query };
}
const PHASES = ["context.query", "situation.query", "reflection.query"];
describe("RF-3110 reasoning off from the first narrative attempt", () => {
    it("RF-3110: every rung of the ladder runs with the reasoning OFF", () => {
        expect([...NARRATIVE_RUNG_NO_THINKING]).toEqual([true, true, true]);
        for (const rung of [1, 2, 3, 4])
            expect(narrativeRungNoThinking(rung)).toBe(true);
    });
    it.each(PHASES)("RF-3110: the first %s attempt sends noThinking and never the thinking budget", async (phase) => {
        const calls = [];
        const rlm = { llmQuery: async (_p, o) => { calls.push(o ?? {}); return "1. [what] body?"; } };
        const query = narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
        await query("prompt", { phase, maxTokens: 768 });
        expect(calls).toHaveLength(1);
        expect(calls[0].rung).toBe(1);
        expect(calls[0].noThinking).toBe(true);
        expect(calls[0].thinkingBudgetTokens).toBeUndefined();
        // The whole ceiling is answer room, floored at pi-ai's MIN_ANSWER_TOKENS.
        expect(calls[0].maxTokens).toBe(Math.max(768, MIN_ANSWER_TOKENS));
    });
    it.each([
        ["anthropic-messages (off admitted)", { api: "anthropic-messages", reasoning: true, id: "a", provider: "p" }, { thinkingEnabled: false }],
        ["google-generative-ai", { api: "google-generative-ai", reasoning: true, id: "g", provider: "p" }, { thinking: { enabled: false } }],
        ["openai-codex-responses", { api: "openai-codex-responses", reasoning: true, id: "c", provider: "p" }, { reasoningEffort: "none" }],
        ["mistral-conversations", { api: "mistral-conversations", reasoning: true, id: "m", provider: "p" }, { reasoningEffort: "none" }],
    ])("RF-3110: %s receives its OWN off vocabulary on the first call", async (_label, model, offOptions) => {
        const { registry, query } = queryOver(model);
        await query("prompt", { phase: "reflection.query", maxTokens: 1280 });
        expect(registry.sent).toHaveLength(1);
        expect(registry.sent[0]).toMatchObject(offOptions);
    });
    it("RF-3110: an openai-completions model with an enforceable budget gets NO reasoning level (pi-ai sends its off value)", async () => {
        const { registry, query } = queryOver({
            api: "openai-completions", reasoning: true, id: "o", provider: "p",
            compat: { supportsThinkingTokenBudget: true },
        });
        await query("prompt", { phase: "situation.query", maxTokens: 768 });
        expect(registry.sent[0]).not.toHaveProperty("reasoningEffort");
        expect(registry.sent[0]).not.toHaveProperty("thinkingBudgets");
    });
    it("RF-3110: an extension provider that admits off is asked with the simple off shape", async () => {
        const { registry, query } = queryOver({
            api: "pi-messages", reasoning: true, id: "x", provider: "p", thinkingLevelMap: { off: "off" },
        });
        await query("prompt", { phase: "context.query", maxTokens: 768 });
        expect(registry.sent[0]).not.toHaveProperty("reasoning");
        expect(registry.sent[0]).not.toHaveProperty("thinkingBudgets");
    });
});
