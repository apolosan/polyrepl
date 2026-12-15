// tests/unit/repl/narrative-provider-contract.test.ts
//
// RF-NARR-PROVIDER-01..03: the narrative provider request speaks pi-ai's vocabulary.
//
// The 2026-11-11 incident (docs/DEBUG_REPORT_2026-11-11.md, measured on
// .agent/events.log): the request carried `thinkingEnabled` and
// `thinkingBudgetTokens` — key names NO provider reads (grep over the installed
// @earendil-works/pi-ai: 0 hits) — so the reasoning control was a no-op, the
// model's reasoning consumed the whole token ceiling (measured: reasoningTokens
// 1535 of maxTokens 1536), the ladder climbed every rung, the phase lease
// expired and the [REFLECTION] degraded with cause `budget`.
//
// pi-ai's contract (dist/api/openai-completions.d.ts:4-9, dist/api/simple-options.js:
// thinkingBudgetForLevel + clampThinkingBudgetToAnswerRoom):
//   reasoningEffort  a ThinkingLevel ("minimal" | "low" | ...)
//   thinkingBudgets  the per-level budget object {minimal, low, medium, high}
//
// These tests pin the REQUEST (what the provider receives), the JOURNAL PROJECTION
// (what the incident record shows) and the FIXTURE (what the suite believes a
// provider does) — never the provider's own behaviour.
//
// The pi-ai drift guard reads the INSTALLED SDK source (the precedent is
// tests/unit/tool-timeout-parametrizable.test.ts, which reads a source file): the
// pinned resolution rules must not rot silently.
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { createHostRegistryBackend, summarizeProviderOptions, } from "../../../src/rlm/backend.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { MIN_ANSWER_TOKENS, NARRATIVE_ANSWER_TOKENS, NARRATIVE_THINKING_TOKENS, narrativeCeiling, } from "../../../src/repl/narrative-budget.js";
import { fakeModel, makeBudgetRegistry, thinkingBudgetOf, } from "../../helpers/budget-provider.js";
/** The keys pi-ai's ModelsApiStreamOptions understands (RF-NARR-PROVIDER-01). */
const PI_AI_OPTION_KEYS = new Set([
    "signal",
    "headers",
    "sessionId",
    "reasoningEffort",
    "thinkingBudgets",
    "timeoutMs",
    "maxTokens",
]);
/** The request polyrepl must NOT send: no provider reads them. */
const LEGACY_OPTION_KEYS = ["thinkingEnabled", "thinkingBudgetTokens"];
const REFLECTION_INPUT = {
    input: 'print("hello")',
    output: "hello",
    ok: true,
    stateKeys: [],
    durationMs: 12,
    scriptBytes: 14,
    outputBytes: 5,
    dumpOk: true,
};
describe("RF-NARR-PROVIDER-01: the request speaks pi-ai's vocabulary", () => {
    it("RF-NARR-PROVIDER-01: a bounded call carries reasoningEffort and thinkingBudgets", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt", { maxTokens: 1536, thinkingBudgetTokens: 256 });
        const opts = registry.calls[0]?.options;
        expect(opts?.reasoningEffort).toBe("minimal");
        expect(opts?.thinkingBudgets?.minimal).toBe(256);
    });
    it("RF-NARR-PROVIDER-01: the request carries no key outside pi-ai's vocabulary", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt", { maxTokens: 1536, thinkingBudgetTokens: 256 });
        const opts = (registry.calls[0]?.options ?? {});
        for (const key of LEGACY_OPTION_KEYS) {
            expect(Object.keys(opts)).not.toContain(key);
        }
        for (const key of Object.keys(opts)) {
            expect(PI_AI_OPTION_KEYS.has(key)).toBe(true);
        }
    });
    it("RF-NARR-PROVIDER-01: the answer room holds the floor for every phase", () => {
        // pi-ai's resolution: the per-level budget, clamped so the answer keeps
        // MIN_ANSWER_TOKENS under the shared ceiling.
        for (const answer of Object.values(NARRATIVE_ANSWER_TOKENS)) {
            const ceiling = narrativeCeiling(answer);
            const bound = thinkingBudgetOf({
                reasoningEffort: "minimal",
                thinkingBudgets: { minimal: NARRATIVE_THINKING_TOKENS },
            });
            expect(bound).toBeDefined();
            const budget = bound ?? 0;
            expect(budget).toBeGreaterThan(0);
            expect(ceiling - Math.min(budget, Math.max(0, ceiling - MIN_ANSWER_TOKENS))).toBeGreaterThanOrEqual(MIN_ANSWER_TOKENS);
        }
    });
    it("RF-NARR-PROVIDER-01: the fixture resolves the bound from pi-ai's vocabulary", () => {
        // The per-level budget wins; without it pi-ai's own default applies.
        expect(thinkingBudgetOf({ reasoningEffort: "minimal", thinkingBudgets: { minimal: 256 } })).toBe(256);
        expect(thinkingBudgetOf({ reasoningEffort: "minimal" })).toBe(1024);
        // No level requested => the provider applies the model's own off level.
        expect(thinkingBudgetOf({})).toBe(0);
    });
});
describe("RF-NARR-PROVIDER-02: the reasoning-off escalation", () => {
    it("RF-NARR-PROVIDER-02: it omits reasoningEffort and fabricates no flag", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt", {
            maxTokens: 1536,
            thinkingBudgetTokens: 256,
            noThinking: true,
        });
        const opts = (registry.calls[0]?.options ?? {});
        expect(opts.reasoningEffort).toBeUndefined();
        expect(opts.thinkingBudgets).toBeUndefined();
        for (const key of LEGACY_OPTION_KEYS) {
            expect(Object.keys(opts)).not.toContain(key);
        }
    });
    it("RF-NARR-PROVIDER-02: a call without a budget keeps the legacy request shape", async () => {
        const registry = makeBudgetRegistry({});
        const backend = createHostRegistryBackend(registry, fakeModel());
        await backend.complete("prompt");
        const opts = registry.calls[0]?.options;
        expect(opts === undefined || !("reasoningEffort" in opts)).toBe(true);
        expect(opts === undefined || !("thinkingBudgets" in opts)).toBe(true);
    });
});
describe("RF-NARR-PROVIDER-03: the journal records what the provider received", () => {
    it("RF-NARR-PROVIDER-03: the projection carries the real keys and drops the legacy ones", () => {
        const summary = summarizeProviderOptions({
            maxTokens: 1536,
            timeoutMs: 10000,
            reasoningEffort: "minimal",
            thinkingBudgets: { minimal: 256 },
            thinkingEnabled: true,
            thinkingBudgetTokens: 256,
            signal: new AbortController().signal,
            sessionId: "sess-1",
        });
        expect(summary).toMatchObject({
            maxTokens: 1536,
            timeoutMs: 10000,
            reasoningEffort: "minimal",
            thinkingBudgets: { minimal: 256 },
        });
        for (const key of LEGACY_OPTION_KEYS) {
            expect(Object.keys(summary ?? {})).not.toContain(key);
        }
        // The session id and the signal never reach the journal.
        expect(Object.keys(summary ?? {})).not.toContain("sessionId");
        expect(Object.keys(summary ?? {})).not.toContain("signal");
    });
});
describe("RF-NARR-PROVIDER-01: a provider that ignores the budget", () => {
    it("RF-NARR-PROVIDER-01: the phase degrades with one typed cause and no deliberation", async () => {
        // The MEASURED provider of the 2026-11-11 incident: the reasoning consumes
        // the ceiling whatever the request asks for, so every rung answers with the
        // deliberation instead of prose.
        const registry = makeBudgetRegistry({ reflection: "1. [what] Done." }, { ignoresThinkingBudget: true });
        const backend = createHostRegistryBackend(registry, fakeModel());
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, (prompt) => backend.complete(prompt, { maxTokens: 1536, thinkingBudgetTokens: 256 }), "lua");
        expect(stageA.llmUsed).toBe(false);
        expect(stageA.cause).toBe("reasoning-only");
        // The published body never carries the model's deliberation.
        expect(stageA.analysis).not.toContain("We need answer");
        expect(stageA.analysis).toContain("analysis unavailable");
    });
});
describe("RF-NARR-PROVIDER-01: the pi-ai contract has not drifted", () => {
    it("RF-NARR-PROVIDER-01: the installed pi-ai still resolves the budget the way the fixture pins it", () => {
        const file = path.resolve(process.cwd(), "node_modules/@earendil-works/pi-ai/dist/api/simple-options.js");
        expect(fs.existsSync(file)).toBe(true);
        const source = fs.readFileSync(file, "utf8");
        // The per-level default the fixture pins (thinkingBudgetForLevel).
        expect(source).toContain("minimal: 1024");
        // The answer-room floor the fixture pins (clampThinkingBudgetToAnswerRoom).
        expect(source).toContain("MIN_ANSWER_TOKENS = 1024");
        expect(source).toContain("clampThinkingBudgetToAnswerRoom");
    });
});
