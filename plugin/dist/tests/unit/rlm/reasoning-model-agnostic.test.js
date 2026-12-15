// tests/unit/rlm/reasoning-model-agnostic.test.ts
//
// The [REFLECTION] 5W2H prose must survive on ANY model (owner, 2026-11-11:
// "Ele deve FUNCIONAR CORRETAMENTE p/ QUALQUER MODELO!").
//
// Measured defect (.agent/events.log 2026-11-11T22:31-22:35Z, model
// minimax/MiniMax-M3.1-Flash, api anthropic-messages, compat.forceAdaptiveThinking,
// thinkingLevelMap {off:null, minimal:null, low:"low"}):
//   - the request carried NO reasoning control (the openai-completions-only gate
//     withheld it; anthropic-messages reads thinkingEnabled/effort, never
//     reasoningEffort/thinkingBudgets);
//   - reasoningTokens 1534-1536 of maxTokens 1536, stopReason "length";
//   - the escalation rung re-sent the IDENTICAL 1536-token request, so it was
//     guaranteed to fail the same way -> `degraded, cause: truncated` on 6/7 turns.
//
//   RF-NARR-AGNOSTIC-01  each pi-ai API receives its OWN reasoning vocabulary, at the
//                        lowest level the model's thinkingLevelMap admits
//   RF-NARR-AGNOSTIC-02  the ceiling never exceeds the model's own maxTokens
//   RF-NARR-AGNOSTIC-03  the reasoning-reserve rule (pure): grows on a cut the
//                        control could not prevent, bounded, never NaN
//   RF-NARR-AGNOSTIC-04  an escalation after such a cut CHANGES the request (larger ceiling)
//   RF-NARR-AGNOSTIC-05  the reserve is learned per model and reused on the next turn
//   RF-NARR-AGNOSTIC-06  obedient models and uncapped calls are untouched (regression guard)
//   RF-NARR-AGNOSTIC-07  end to end: stage A publishes 5W2H prose on the measured model
//   RF-NARR-AGNOSTIC-08  an unboundable reasoning model starts with a seed reserve (first call wins)
//
// No network: a recording registry implements the measured token accounting.
import { afterEach, describe, expect, it } from "vitest";
import { buildProviderOptions, createHostRegistryBackend } from "../../../src/rlm/backend.js";
import { reasoningControlFor } from "../../../src/rlm/reasoning-control.js";
import { nextReasoningReserve, reasoningReserveFor, REASONING_RESERVE_MAX_TOKENS, REASONING_RESERVE_SEED_TOKENS, resetReasoningReservesForTests, } from "../../../src/rlm/reasoning-reserve.js";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
/** The model record of the incident, verbatim from ~/.pi/agent/models-store.json. */
const MINIMAX_FLASH = {
    id: "MiniMax-M3.1-Flash",
    provider: "minimax",
    api: "anthropic-messages",
    reasoning: true,
    maxTokens: 524288,
    contextWindow: 1000000,
    thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high" },
    compat: { forceAdaptiveThinking: true },
};
function model(over) {
    return { id: "m", provider: "p", reasoning: true, ...over };
}
const PROSE = "1. [what] What does the script print? A greeting?\n" +
    "2. [who] Who reads the output? The agent?\n" +
    "3. [why] Why probe the surface first? To confirm the REPL is alive?";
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
/**
 * A model with INTRINSIC reasoning: it ignores every reasoning control and obeys
 * only maxTokens (the measured MiniMax-M3.1-Flash). The answer is published only
 * when reasoning + answer fit the ceiling; otherwise the body is length-cut.
 */
function intrinsicRegistry(reasoningTokens = 1535, answerTokens = 600, text = PROSE) {
    const calls = [];
    return {
        calls,
        async complete(_m, _c, options) {
            calls.push({ ...(options ?? {}) });
            const ceiling = typeof options?.maxTokens === "number" ? options.maxTokens : Number.POSITIVE_INFINITY;
            const fits = ceiling >= reasoningTokens + answerTokens;
            const reasoning = Math.min(reasoningTokens, ceiling);
            return {
                role: "assistant",
                content: fits ? [{ type: "text", text }] : [{ type: "text", text: text.slice(0, 12) }],
                stopReason: fits ? "stop" : "length",
                usage: {
                    input: 500,
                    output: fits ? reasoning + answerTokens : ceiling,
                    reasoning,
                    totalTokens: 0,
                },
                provider: "minimax",
                model: "MiniMax-M3.1-Flash",
            };
        },
    };
}
/** An obedient model: honours the bound, reasons a little, answers in full. */
function obedientRegistry() {
    const calls = [];
    return {
        calls,
        async complete(_m, _c, options) {
            calls.push({ ...(options ?? {}) });
            return {
                role: "assistant",
                content: [{ type: "text", text: PROSE }],
                stopReason: "stop",
                usage: { input: 500, output: 400, reasoning: 60, totalTokens: 0 },
                provider: "test",
                model: "obedient",
            };
        },
    };
}
function ladderOver(registry, m) {
    const backend = createHostRegistryBackend(registry, m);
    const rlm = { llmQuery: (p, o) => backend.complete(p, o) };
    return narrativeQueryFor(rlm, undefined, undefined, { thinkingBudgetTokens: 256 });
}
afterEach(() => resetReasoningReservesForTests());
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-01: each API receives its own reasoning vocabulary", () => {
    it("RF-NARR-AGNOSTIC-01: the measured adaptive model gets the lowest level its map admits (effort low), on every rung", () => {
        for (const noThinking of [false, true]) {
            const opts = buildProviderOptions(undefined, undefined, undefined, 10_000, 1536, 256, noThinking, MINIMAX_FLASH);
            expect(opts.thinkingEnabled).toBe(true);
            expect(opts.effort).toBe("low");
            expect(opts).not.toHaveProperty("reasoningEffort");
            expect(opts).not.toHaveProperty("thinkingBudgets");
        }
    });
    it("RF-NARR-AGNOSTIC-01: an anthropic model that admits `off` is sent thinkingEnabled:false (a 256-token bound is below the API's 1024 floor)", () => {
        const m = model({ api: "anthropic-messages" });
        for (const noThinking of [false, true]) {
            const opts = buildProviderOptions(undefined, undefined, undefined, 10_000, 1536, 256, noThinking, m);
            expect(opts.thinkingEnabled).toBe(false);
            expect(opts).not.toHaveProperty("thinkingBudgetTokens");
            expect(opts).not.toHaveProperty("reasoningEffort");
        }
    });
    it("RF-NARR-AGNOSTIC-01: a NON-reasoning model of any API gets no reasoning key at all", () => {
        for (const api of ["anthropic-messages", "google-generative-ai", "openai-responses", "mistral-conversations", "omni-prompt-tools"]) {
            const opts = buildProviderOptions(undefined, undefined, undefined, 10_000, 1536, 256, false, model({ api, reasoning: false }));
            for (const key of ["thinkingEnabled", "effort", "thinking", "reasoning", "reasoningEffort", "thinkingBudgets"]) {
                expect(opts, `${api}:${key}`).not.toHaveProperty(key);
            }
        }
    });
    it("RF-NARR-AGNOSTIC-01: google APIs get thinking{enabled,budgetTokens} bounded and thinking{enabled:false} off", () => {
        for (const api of ["google-generative-ai", "google-vertex"]) {
            const m = model({ api });
            expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, m).thinking).toEqual({
                enabled: true,
                budgetTokens: 256,
            });
            expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, true, m).thinking).toEqual({ enabled: false });
        }
    });
    it("RF-NARR-AGNOSTIC-01: the responses APIs never omit the effort (omission = the model's DEFAULT effort)", () => {
        for (const api of ["openai-responses", "azure-openai-responses"]) {
            for (const noThinking of [false, true]) {
                expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, noThinking, model({ api })).reasoningEffort).toBe("minimal");
            }
        }
        const codex = model({ api: "openai-codex-responses" });
        expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, codex).reasoningEffort).toBe("minimal");
        expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, true, codex).reasoningEffort).toBe("none");
    });
    it("RF-NARR-AGNOSTIC-01: mistral reasoning models are sent reasoningEffort none", () => {
        for (const noThinking of [false, true]) {
            expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, noThinking, model({ api: "mistral-conversations" }))
                .reasoningEffort).toBe("none");
        }
    });
    it("RF-NARR-AGNOSTIC-01: extension / simple-vocabulary APIs get reasoning + thinkingBudgets bounded and NO level off", () => {
        for (const api of ["omni-prompt-tools", "bedrock-converse-stream", "pi-messages"]) {
            const bounded = buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, model({ api }));
            expect(bounded.reasoning, api).toBe("minimal");
            expect(bounded.thinkingBudgets, api).toEqual({ minimal: 256 });
            const off = buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, true, model({ api }));
            expect(off, api).not.toHaveProperty("reasoning");
            expect(off, api).not.toHaveProperty("thinkingBudgets");
        }
    });
    it("RF-NARR-AGNOSTIC-01: the thinkingLevelMap is honoured — a forbidden level is skipped, never sent", () => {
        const m = model({ api: "omni-prompt-tools", thinkingLevelMap: { off: null, minimal: null } });
        const bounded = buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, m);
        expect(bounded.reasoning).toBe("low");
        expect(bounded.thinkingBudgets).toEqual({ low: 256 });
        // `off` is forbidden too: the off rung falls back to the same floor.
        expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, true, m).reasoning).toBe("low");
    });
    it("RF-NARR-AGNOSTIC-01: the control kind tells the ladder whether a cut can still be prevented by the off switch", () => {
        expect(reasoningControlFor(MINIMAX_FLASH, { noThinking: false, budgetTokens: 256 }).kind).toBe("floor");
        expect(reasoningControlFor(model({ api: "anthropic-messages" }), { noThinking: false, budgetTokens: 256 }).kind).toBe("off");
        expect(reasoningControlFor(model({ api: "google-vertex" }), { noThinking: false, budgetTokens: 256 }).kind).toBe("bounded");
        expect(reasoningControlFor(model({ api: "google-vertex" }), { noThinking: true, budgetTokens: 256 }).kind).toBe("off");
        expect(reasoningControlFor(undefined, { noThinking: false, budgetTokens: 256 }).kind).toBe("none");
        expect(reasoningControlFor(model({ api: "anthropic-messages", reasoning: false }), { noThinking: false }).kind).toBe("none");
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-02: the ceiling never exceeds the model's own maxTokens", () => {
    it("RF-NARR-AGNOSTIC-02: a request above the model cap is clamped to it; below it is untouched", () => {
        const small = model({ api: "omni-prompt-tools", maxTokens: 1000 });
        expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, small).maxTokens).toBe(1000);
        expect(buildProviderOptions(undefined, undefined, undefined, 1, 900, 256, false, small).maxTokens).toBe(900);
        // No (or junk) model cap: the request is forwarded verbatim.
        for (const cap of [undefined, 0, -1, Number.NaN]) {
            expect(buildProviderOptions(undefined, undefined, undefined, 1, 1536, 256, false, model({ maxTokens: cap })).maxTokens).toBe(1536);
        }
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-03: the reasoning-reserve rule", () => {
    it("RF-NARR-AGNOSTIC-03: a cut inside the reasoning at least DOUBLES the next ceiling and covers the observed reasoning", () => {
        const next = nextReasoningReserve(0, { sentMaxTokens: 1536, stopReason: "length", reasoningTokens: 1535 });
        expect(next).toBeGreaterThanOrEqual(1536);
        expect(next).toBeGreaterThan(1535);
    });
    it("RF-NARR-AGNOSTIC-03: repeated cuts grow monotonically and stop at the cap", () => {
        let r = 0;
        const seen = [];
        for (let i = 0; i < 12; i++) {
            r = nextReasoningReserve(r, { sentMaxTokens: 1536 + r, stopReason: "length", reasoningTokens: 1536 + r });
            seen.push(r);
        }
        for (let i = 1; i < seen.length; i++)
            expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
        expect(Math.max(...seen)).toBe(REASONING_RESERVE_MAX_TOKENS);
    });
    it("RF-NARR-AGNOSTIC-03: a cut without a reasoning breakdown still grows (the provider may not report it)", () => {
        expect(nextReasoningReserve(0, { sentMaxTokens: 1536, stopReason: "length" })).toBeGreaterThanOrEqual(1536);
    });
    it("RF-NARR-AGNOSTIC-03: a complete answer keeps room for the reasoning it showed and slowly releases the rest", () => {
        expect(nextReasoningReserve(0, { sentMaxTokens: 3000, stopReason: "stop", reasoningTokens: 1600 })).toBe(2000);
        const decayed = nextReasoningReserve(3000, { sentMaxTokens: 4536, stopReason: "stop", reasoningTokens: 0 });
        expect(decayed).toBeLessThan(3000);
        expect(decayed).toBeGreaterThan(0);
        expect(nextReasoningReserve(0, { sentMaxTokens: 1536, stopReason: "stop", reasoningTokens: 0 })).toBe(0);
    });
    it.each([
        [{ sentMaxTokens: Number.NaN, stopReason: "length", reasoningTokens: Number.NaN }],
        [{ sentMaxTokens: -5, stopReason: "length", reasoningTokens: -5 }],
        [{ sentMaxTokens: 1536, stopReason: "stop", reasoningTokens: Number.POSITIVE_INFINITY }],
    ])("RF-NARR-AGNOSTIC-03: junk accounting never yields NaN, a negative or an unbounded reserve (%o)", (obs) => {
        for (const prev of [0, 500, Number.NaN]) {
            const r = nextReasoningReserve(prev, obs);
            expect(Number.isInteger(r)).toBe(true);
            expect(r).toBeGreaterThanOrEqual(0);
            expect(r).toBeLessThanOrEqual(REASONING_RESERVE_MAX_TOKENS);
        }
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-04: an escalation after an unpreventable cut changes the request", () => {
    it("RF-NARR-AGNOSTIC-04: a reasoner heavier than the seed — rung 2 asks for a LARGER ceiling and the prose is returned", async () => {
        const registry = intrinsicRegistry(3000, 600);
        const query = ladderOver(registry, MINIMAX_FLASH);
        const out = await query("p", { maxTokens: 1536, phase: "reflection.query", leaseMs: 26_000, rejectTruncated: true });
        expect(out).toBe(PROSE);
        expect(registry.calls.length).toBe(2);
        expect(registry.calls[1].maxTokens).toBeGreaterThan(registry.calls[0].maxTokens);
    });
    it("RF-NARR-AGNOSTIC-04: no rung ever re-sends an identical request after a length cut", async () => {
        const registry = intrinsicRegistry(3000, 600);
        const query = ladderOver(registry, MINIMAX_FLASH);
        await query("p", { maxTokens: 1536, phase: "reflection.query", leaseMs: 60_000, rejectTruncated: true }).catch(() => undefined);
        const ceilings = registry.calls.map((c) => c.maxTokens);
        expect(new Set(ceilings).size).toBe(ceilings.length);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-08: a reasoning model whose control cannot bound the reasoning starts with a seed reserve", () => {
    it("RF-NARR-AGNOSTIC-08: the measured model publishes on the FIRST call of its first contact (the 26 s lease cannot pay two 10 s rungs)", async () => {
        const registry = intrinsicRegistry();
        const out = await ladderOver(registry, MINIMAX_FLASH)("p", {
            maxTokens: 1536,
            phase: "reflection.query",
            leaseMs: 26_000,
            rejectTruncated: true,
        });
        expect(out).toBe(PROSE);
        expect(registry.calls.length).toBe(1);
        expect(registry.calls[0].maxTokens).toBeGreaterThanOrEqual(1536 + REASONING_RESERVE_SEED_TOKENS);
    });
    it("RF-NARR-AGNOSTIC-08: no seed for a bounded control, an off switch, a non-reasoning model or an uncapped call", async () => {
        const cases = [
            [model({ id: "seed-bounded", api: "google-vertex" }), false], // bounded
            [model({ id: "seed-off", api: "anthropic-messages" }), false], // off admitted
            [model({ id: "seed-plain", api: "anthropic-messages", reasoning: false }), false], // none, not a reasoner
        ];
        for (const [m, noThinking] of cases) {
            const registry = obedientRegistry();
            const backend = createHostRegistryBackend(registry, m);
            await backend.complete("p", { maxTokens: 1536, thinkingBudgetTokens: 256, noThinking });
            expect(registry.calls[0].maxTokens, String(m.api)).toBe(1536);
        }
    });
});
describe("RF-NARR-AGNOSTIC-05: the reserve is learned per model and reused on the next turn", () => {
    it("RF-NARR-AGNOSTIC-05: a NEW backend for the same model starts with the learned room — one call, prose", async () => {
        await ladderOver(intrinsicRegistry(), MINIMAX_FLASH)("p", {
            maxTokens: 1536,
            phase: "reflection.query",
            leaseMs: 26_000,
            rejectTruncated: true,
        });
        expect(reasoningReserveFor("minimax/MiniMax-M3.1-Flash")).toBeGreaterThan(0);
        const nextTurn = intrinsicRegistry();
        const out = await ladderOver(nextTurn, MINIMAX_FLASH)("p", {
            maxTokens: 1536,
            phase: "reflection.query",
            leaseMs: 26_000,
            rejectTruncated: true,
        });
        expect(out).toBe(PROSE);
        expect(nextTurn.calls.length).toBe(1);
    });
    it("RF-NARR-AGNOSTIC-05: another model never inherits the learned room", async () => {
        await ladderOver(intrinsicRegistry(), MINIMAX_FLASH)("p", { maxTokens: 1536, phase: "reflection.query", rejectTruncated: true });
        const other = obedientRegistry();
        await ladderOver(other, model({ id: "other", provider: "x", api: "omni-prompt-tools" }))("p", {
            maxTokens: 1536,
            phase: "reflection.query",
        });
        expect(other.calls[0].maxTokens).toBe(1536);
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-06: obedient models and uncapped calls are untouched", () => {
    it("RF-NARR-AGNOSTIC-06: a model whose bound is honoured keeps the exact phase ceiling over many calls", async () => {
        const registry = obedientRegistry();
        const m = model({ api: "google-vertex" });
        for (let i = 0; i < 5; i++) {
            await ladderOver(registry, m)("p", { maxTokens: 1536, phase: "reflection.query", rejectTruncated: true });
        }
        expect(registry.calls.map((c) => c.maxTokens)).toEqual([1536, 1536, 1536, 1536, 1536]);
    });
    it("RF-NARR-AGNOSTIC-06: an uncapped call (the REPL llm_query path) never receives a reserve", async () => {
        const registry = intrinsicRegistry();
        await ladderOver(registry, MINIMAX_FLASH)("p", { maxTokens: 1536, phase: "reflection.query", rejectTruncated: true });
        const repl = intrinsicRegistry();
        await createHostRegistryBackend(repl, MINIMAX_FLASH).complete("p");
        expect(repl.calls[0]).not.toHaveProperty("maxTokens");
    });
});
// ---------------------------------------------------------------------------
describe("RF-NARR-AGNOSTIC-07: the reported symptom, end to end", () => {
    it("RF-NARR-AGNOSTIC-07: stage A publishes the 5W2H prose on the measured model (first contact)", async () => {
        const query = ladderOver(intrinsicRegistry(), MINIMAX_FLASH);
        const stageA = await generateReflectionStageA(REFLECTION_INPUT, (prompt) => query(prompt, { maxTokens: 1536, phase: "reflection.query", leaseMs: 26_000, rejectTruncated: true }), "lua");
        expect(stageA.llmUsed).toBe(true);
        expect(stageA.analysis).toMatch(/\[what\]/);
        expect(stageA.analysis).toMatch(/\[why\]/);
    });
});
