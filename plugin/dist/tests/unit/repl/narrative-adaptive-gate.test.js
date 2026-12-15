// tests/unit/repl/narrative-adaptive-gate.test.ts
//
// RF-3125 (owner decision 2026-11-19): the narrative sub-LLM calls are scheduled by an ADAPTIVE
// per-model gate — up to 4 concurrent requests, halved on every transient provider failure
// (429 / overloaded / 5xx / timeout), +1 per success back to 4, never below 1 — and the queue is
// served by urgency (reflection > situation > context), then FIFO.
// RF-3126 (owner decision 2026-11-19, amends the retired fallback-chain/hedge requirements): polyrepl
// is model-agnostic — the narrative uses ONLY the model pi selected for the main agent; it never
// picks other registry models as backups.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { NARRATIVE_GATE_MAX_CONCURRENCY, acquireNarrativeGate, narrativeGateCapacity, narrativeQueryFor, resetNarrativeGateForTests, } from "../../../src/repl/rlm-wiring.js";
import { narrativeModelOptions, resetLearnerPipelineForTests, runLearnerPipeline, startPreScriptNarrative, } from "../../../src/repl/learner-pipeline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { resetReasoningMandatoryForTests } from "../../../src/rlm/backend.js";
import { flush, tmpRoot } from "../narrative-harness.js";
const PROSE = "1. [what] Which file is read?";
const roots = [];
afterEach(() => {
    resetNarrativeGateForTests();
    resetLearnerPipelineForTests();
    resetReasoningMandatoryForTests();
    for (const r of roots.splice(0))
        fs.rmSync(r, { recursive: true, force: true });
});
async function pending(p) {
    let g;
    void p.then((v) => { g = v; });
    await flush();
    return g;
}
describe("RF-3125: adaptive per-model concurrency (AIMD)", () => {
    it("RF-3125: an adaptive key admits exactly NARRATIVE_GATE_MAX_CONCURRENCY (4) calls; the next one waits", async () => {
        expect(NARRATIVE_GATE_MAX_CONCURRENCY).toBe(4);
        const held = await Promise.all([0, 1, 2, 3].map(() => acquireNarrativeGate("m", 1, undefined, true)));
        expect(await pending(acquireNarrativeGate("m", 1, undefined, true))).toBeUndefined();
        held[0].release("ok");
        await flush();
        for (const g of held.slice(1))
            g.release("ok");
    });
    it("RF-3125: a transient failure halves the capacity (4 -> 2) and the gate then admits only 2", async () => {
        const a = await acquireNarrativeGate("m", 1, undefined, true);
        a.release("overload");
        expect(narrativeGateCapacity("m")).toBe(2);
        const held = await Promise.all([0, 1].map(() => acquireNarrativeGate("m", 1, undefined, true)));
        expect(await pending(acquireNarrativeGate("m", 1, undefined, true))).toBeUndefined();
        for (const g of held)
            g.release("ok");
    });
    it("RF-3125: each success recovers +1 up to 4, never beyond", async () => {
        for (let i = 0; i < 2; i++)
            (await acquireNarrativeGate("m", 1, undefined, true)).release("overload");
        expect(narrativeGateCapacity("m")).toBe(1);
        const seen = [];
        for (let i = 0; i < 5; i++) {
            (await acquireNarrativeGate("m", 1, undefined, true)).release("ok");
            seen.push(narrativeGateCapacity("m"));
        }
        expect(seen).toEqual([2, 3, 4, 4, 4]);
    });
    it("RF-3125: repeated failures never drop below 1 — the work still progresses one at a time", async () => {
        for (let i = 0; i < 6; i++)
            (await acquireNarrativeGate("m", 1, undefined, true)).release("overload");
        expect(narrativeGateCapacity("m")).toBe(1);
        const g = await pending(acquireNarrativeGate("m", 1, undefined, true));
        expect(g).toBeDefined();
        g.release();
    });
    it("RF-3125: a neutral release (no outcome) leaves the capacity unchanged", async () => {
        (await acquireNarrativeGate("m", 1, undefined, true)).release("overload");
        (await acquireNarrativeGate("m", 1, undefined, true)).release();
        expect(narrativeGateCapacity("m")).toBe(2);
    });
    it("RF-3125: capacities are per model — one overloaded model never throttles another", async () => {
        (await acquireNarrativeGate("slow/model", 1, undefined, true)).release("overload");
        expect(narrativeGateCapacity("slow/model")).toBe(2);
        expect(narrativeGateCapacity("fast/model")).toBe(NARRATIVE_GATE_MAX_CONCURRENCY);
    });
    it("RF-3125: queued work is served by urgency — reflection, then situation, then context — FIFO within a class", async () => {
        for (let i = 0; i < 2; i++)
            (await acquireNarrativeGate("m", 1, undefined, true)).release("overload");
        const hold = await acquireNarrativeGate("m", 2, undefined, true); // capacity 1, slot taken
        const order = [];
        const wait = (label, prio) => acquireNarrativeGate("m", prio, undefined, true).then((g) => { order.push(label); g.release(); });
        const all = [wait("context-1", 2), wait("situation", 1), wait("context-2", 2), wait("reflection", 0)];
        await flush();
        hold.release();
        await Promise.all(all);
        expect(order).toEqual(["reflection", "situation", "context-1", "context-2"]);
    });
    it("RF-3125: the ladder reports outcomes — a transient failure then a success leaves the model at 3", async () => {
        let n = 0;
        const rlm = { llmQuery: async () => (++n === 1 ? Promise.reject(new Error('429 rate_limit_error "retry-after": 0')) : PROSE) };
        const timers = { now: () => 0, setTimeoutFn: (fn) => { fn(); return {}; }, clearTimeoutFn: () => { } };
        const q = narrativeQueryFor(rlm, undefined, undefined, { providerKey: "acme/m", adaptiveGate: true }, timers);
        expect(await q("p", { phase: "reflection.query" })).toBe(PROSE);
        expect(narrativeGateCapacity("acme/m")).toBe(3);
    });
    it("RF-3125: four concurrent narrative calls on one adaptive model all reach the wire at once (no added latency)", async () => {
        const started = [];
        const settle = [];
        const rlm = { llmQuery: (_p, o) => new Promise((r) => { started.push(String(o?.phase)); settle.push(() => r(PROSE)); }) };
        const q = narrativeQueryFor(rlm, undefined, undefined, { providerKey: "acme/m", adaptiveGate: true });
        const calls = ["reflection.query", "situation.query", "context.query", "reflection.query"].map((phase) => q("p", { phase }));
        await flush();
        expect(started).toHaveLength(4);
        for (const s of settle)
            s();
        await Promise.all(calls);
    });
});
const model = (provider, id, price) => ({
    provider, id, api: "openai-completions", input: ["text"], reasoning: false,
    cost: { input: price, output: price, cacheRead: 0, cacheWrite: 0 },
});
const SESSION = model("acme", "session-model", 3);
const FREE = model("open", "free-model", 0);
function hostRegistry(sessionFails) {
    const asked = [];
    return {
        asked,
        getAvailable: () => [SESSION, FREE],
        hasConfiguredAuth: () => true,
        complete: async (m, context) => {
            asked.push(m.id);
            if (sessionFails && m.id === "session-model") {
                return { role: "assistant", content: [], stopReason: "error", errorMessage: "401 Unauthorized: key revoked" };
            }
            const prompt = String(context.messages[0]?.content ?? "");
            const text = prompt.includes("REINFORCEMENT VERDICT")
                ? `1. [reinforcement] Written by ${m.id}. [score:+4]`
                : prompt.includes("REFLECTION STAGE A") ? `1. [what] Which value does ${m.id} see?` : `Summary by ${m.id}.`;
            return { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", usage: { input: 5, output: 9 } };
        },
    };
}
async function productionTurn(sessionFails) {
    const root = tmpRoot("polyrepl-agnostic-");
    roots.push(root);
    rememberReflectionActive(true, root);
    const registry = hostRegistry(sessionFails);
    const ctx = { modelRegistry: registry, model: SESSION, cwd: root };
    const pre = await startPreScriptNarrative({ projectRoot: root, language: "lua", code: "x = 1", ctx, turnId: "t-agnostic" });
    const result = await runLearnerPipeline({
        projectRoot: root, language: "lua", code: "x = 1", ok: true, durationMs: 3, rawOutput: "",
        stateKeys: [], dumpOk: true, ctx, preNarrative: pre,
        readContext: async () => null, writeContext: async () => { },
    });
    const outcome = fs.readFileSync(journalPathFor(root), "utf8").split("\n").filter(Boolean)
        .map((l) => JSON.parse(l)).find((e) => e.event === "reflection_outcome");
    return { registry, result, outcome };
}
describe("RF-3126: the narrative uses only the model pi selected for the main agent", () => {
    it("RF-3126: a failing session model is NEVER replaced by another registry model (no backups)", async () => {
        const { registry, result, outcome } = await productionTurn(true);
        expect(registry.asked).toContain("session-model");
        expect(registry.asked).not.toContain("free-model");
        expect(result.reflection).not.toContain("free-model");
        expect(outcome).toMatchObject({ prose: "deterministic" });
    }, 60_000);
    it("RF-3126: a healthy session model answers every narrative section by itself", async () => {
        const { registry, result, outcome } = await productionTurn(false);
        expect(new Set(registry.asked)).toEqual(new Set(["session-model"]));
        expect(result.reflection).toContain("Which value does session-model see?");
        expect(outcome).toMatchObject({ prose: "model", verdict: "model" });
    }, 60_000);
    it("RF-3126 / RF-3125: production options name the session model as the adaptive gate key and carry no model chain", () => {
        const opts = narrativeModelOptions({ model: SESSION });
        expect(opts).toEqual({ model: "acme/session-model", providerKey: "acme/session-model", adaptiveGate: true });
        expect(narrativeModelOptions({})).toEqual({ adaptiveGate: true });
    });
});
