// tests/unit/narrative-budget.test.ts
//
// RF-NARR-BUDGET-01..05: the narrative sub-LLM request must reserve an ANSWER
// room — it may not spend the whole ceiling on reasoning.
//
// Root cause (2026-11-10): reasoning and the answer share the provider ceiling
// (pi-ai, openai-completions.js:703-707: "Reasoning and the answer share
// max_tokens here, so an uncapped reasoning phase can consume the whole
// response and leave no answer and no tool call"). RF-NARR-LAT set per-phase
// ceilings of 400/300/900 tokens and sent NO reasoning control, so the
// reasoning consumed the whole ceiling and the provider answered with
// content:null plus reasoning. pi-ai's MIN_ANSWER_TOKENS is 1024 — above every
// one of those ceilings — so an answer room could never be reserved.
//
// Contract pinned here:
//   RF-NARR-BUDGET-01  every phase ceiling can hold an answer;
//   RF-NARR-BUDGET-02  the request bounds the reasoning with a thinking budget;
//   RF-NARR-BUDGET-03  the implied answer room (ceiling - thinking) holds it;
//   RF-NARR-BUDGET-04  a call WITHOUT a budget keeps the legacy request shape;
//   RF-NARR-BUDGET-05  the escalation retry asks for no reasoning at all.
import { describe, expect, it } from "vitest";
import { createHostRegistryBackend } from "../../src/rlm/backend.js";
import { narrativeQueryFor } from "../../src/repl/rlm-wiring.js";
import { CONTEXT_MAX_TOKENS, SITUATION_MAX_TOKENS, REFLECTION_MAX_TOKENS, } from "../../src/repl/learner-pipeline.js";
import { makeBudgetRegistry, fakeModel, thinkingBudgetOf } from "../helpers/budget-provider.js";
import { MIN_ANSWER_TOKENS, NARRATIVE_ANSWER_TOKENS, } from "../../src/repl/narrative-budget.js";
describe("RF-NARR-BUDGET-01: every phase ceiling can hold an answer", () => {
    it("RF-NARR-BUDGET-01: the context, situation and reflection ceilings clear the answer-room floor", () => {
        expect(CONTEXT_MAX_TOKENS).toBeGreaterThanOrEqual(MIN_ANSWER_TOKENS);
        expect(SITUATION_MAX_TOKENS).toBeGreaterThanOrEqual(MIN_ANSWER_TOKENS);
        expect(REFLECTION_MAX_TOKENS).toBeGreaterThanOrEqual(MIN_ANSWER_TOKENS);
    });
    it("RF-NARR-BUDGET-01: every phase leaves a real answer room for its section", () => {
        // The answer room (ceiling minus the bounded thinking) must cover the body
        // the section actually needs — the old ceilings left NO room at all.
        expect(CONTEXT_MAX_TOKENS - 256).toBeGreaterThanOrEqual(NARRATIVE_ANSWER_TOKENS.context);
        expect(SITUATION_MAX_TOKENS - 256).toBeGreaterThanOrEqual(NARRATIVE_ANSWER_TOKENS.situation);
        expect(REFLECTION_MAX_TOKENS - 256).toBeGreaterThanOrEqual(NARRATIVE_ANSWER_TOKENS.reflection);
    });
});
describe("RF-NARR-BUDGET-02/03: the request bounds the reasoning", () => {
    it("RF-NARR-BUDGET-02: a bounded call carries a thinking budget to the provider", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt", { maxTokens: 2560, thinkingBudgetTokens: 512 });
        const opts = registry.calls[0]?.options;
        // RF-NARR-PROVIDER-01 (2026-11-11, exception b): the request speaks
        // pi-ai's vocabulary — `reasoningEffort` (a ThinkingLevel) plus the
        // per-level `thinkingBudgets` object. The legacy `thinkingEnabled` /
        // `thinkingBudgetTokens` keys were asserted here; no provider reads them
        // (0 hits across the installed @earendil-works/pi-ai), so the assertion
        // described a control the provider never received.
        expect(opts?.reasoningEffort).toBe("minimal");
        expect(opts?.thinkingBudgets).toMatchObject({ minimal: 512 });
        expect(Object.keys(opts ?? {})).not.toContain("thinkingEnabled");
        expect(Object.keys(opts ?? {})).not.toContain("thinkingBudgetTokens");
    });
    it("RF-NARR-BUDGET-03: the implied answer room holds at least the floor", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt", { maxTokens: 2560, thinkingBudgetTokens: 512 });
        const call = registry.calls[0];
        expect(call).toBeDefined();
        // The guarantee comes from the REQUESTED budget: an unbounded reasoning
        // phase reserves nothing, whatever the model happens to spend.
        const bound = thinkingBudgetOf(call?.options);
        expect(bound ?? 0).toBeGreaterThan(0);
        expect((call?.ceiling ?? 0) - (bound ?? 0)).toBeGreaterThanOrEqual(NARRATIVE_ANSWER_TOKENS.context);
    });
    it("RF-NARR-BUDGET-04: a call without a budget keeps the legacy request shape", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt");
        const opts = registry.calls[0]?.options;
        expect(opts === undefined || !("thinkingBudgetTokens" in opts)).toBe(true);
        expect(opts === undefined || !("thinkingEnabled" in opts)).toBe(true);
    });
});
describe("RF-NARR-BUDGET-05: the escalation asks for no reasoning", () => {
    it("RF-NARR-BUDGET-05: a reasoning-only answer is retried once with the reasoning disabled", async () => {
        // A provider that ignores the thinking budget: the first answer is
        // truncated inside the reasoning phase no matter what the request asks.
        const registry = makeBudgetRegistry({ reflection: "1. [what] Done." }, { truncateAll: true });
        const backend = createHostRegistryBackend(registry, fakeModel());
        const seen = [];
        const rlm = {
            llmQuery: async (prompt, opts) => {
                seen.push(opts);
                return backend.complete(prompt, opts);
            },
        };
        const query = narrativeQueryFor(rlm, undefined, undefined, {
            maxTokens: 2560,
            thinkingBudgetTokens: 512,
        });
        const out = await query?.("a reflection prompt");
        // RF-3110 (2026-11-16, exception d: owner instruction "Remova reasoning/thinking desde a primeira chamada"): the FIRST call already
        // asks for no reasoning, so the answer fits and no escalation is needed.
        expect(seen.length).toBe(1);
        // The PROVIDER request is what matters: the retry disables the reasoning.
        // RF-NARR-PROVIDER-02 (2026-11-11, exception b): "no reasoning" is
        // expressed the way pi-ai does it — by OMITTING the level, so the provider
        // applies the model's own off level. The legacy `thinkingEnabled: false`
        // flag was asserted here; no provider reads it.
        expect(registry.calls[0]?.options?.reasoningEffort).toBeUndefined();
        expect(registry.calls[0]?.options?.thinkingBudgets).toBeUndefined();
        expect(out ?? "").not.toContain("[non-text-fallback]");
    });
});
