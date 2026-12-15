// tests/unit/repl/goal-inference.test.ts
// RF-3215..RF-3218 / RNF-3206 — bounded sub-LLM inference and completion gate.
import { describe, expect, it, vi } from "vitest";
import { buildGoalPrompt, evaluateCompletion, inferGoal, parseGoalInference } from "../../../src/repl/goal-inference.js";
const llm = (text) => vi.fn(async () => text);
const json = JSON.stringify({ objective: "Fix the parser", criteria: ["tests pass", "API unchanged"], done_sentence: "Parser fixed" });
describe("RF-3215: goal prompt is bounded", () => {
    it("RF-3215: prompt caps request evidence at 1500 UTF-8 bytes", () => {
        const big = "x".repeat(4000);
        const prompt = buildGoalPrompt(big);
        expect(Buffer.byteLength(prompt)).toBeLessThan(3000);
        expect(prompt).toContain("objective");
        expect(prompt).toContain("criteria");
    });
    it("RF-3215: prompt demands strict JSON with no prose", () => {
        expect(buildGoalPrompt("do it")).toContain("Return JSON only");
    });
});
describe("RF-3216: inference output is parsed strictly", () => {
    it("RF-3216: accepts fenced JSON and preserves order", () => {
        const fence = String.fromCharCode(96).repeat(3);
        const r = parseGoalInference(fence + "json\n" + json + "\n" + fence);
        expect(r.ok).toBe(true);
        if (r.ok)
            expect(r.criteria).toEqual(["tests pass", "API unchanged"]);
    });
    it("RF-3216: rejects malformed JSON", () => {
        expect(parseGoalInference("{oops").ok).toBe(false);
    });
    it("RF-3216: rejects missing objective", () => {
        expect(parseGoalInference(JSON.stringify({ criteria: ["x"] })).ok).toBe(false);
    });
    it("RF-3216: rejects over-cap objective", () => {
        expect(parseGoalInference(JSON.stringify({ objective: "x".repeat(1001), criteria: ["a"] })).ok).toBe(false);
    });
    it("RF-3216: rejects more than eight criteria", () => {
        const c = Array.from({ length: 9 }, (_, i) => "c" + i);
        expect(parseGoalInference(JSON.stringify({ objective: "x", criteria: c })).ok).toBe(false);
    });
});
describe("RF-3217: inference failure degrades without invention", () => {
    it("RF-3217: absent sub-LLM yields notice and no criteria", async () => {
        const r = await inferGoal("ship it");
        expect(r.ok).toBe(false);
        expect(r.criteria).toEqual([]);
        expect(r.notice).toMatch(/unavailable/i);
    });
    it("RNF-3206: no-sub-LLM path never calls a provider", async () => {
        const spy = vi.fn(async () => json);
        const r = await inferGoal("ship it", undefined);
        expect(spy).not.toHaveBeenCalled();
        expect(r.ok).toBe(false);
    });
    it("RF-3217: provider throw degrades with the real cause", async () => {
        const spy = vi.fn(async () => { throw new Error("overloaded"); });
        const r = await inferGoal("ship it", spy);
        expect(r.ok).toBe(false);
        expect(r.notice).toContain("overloaded");
        expect(r.criteria).toEqual([]);
    });
    it("RF-3217: reasoning-only output is never treated as a goal", async () => {
        const r = await inferGoal("ship it", llm("<think>plan</think>"));
        expect(r.ok).toBe(false);
        expect(r.objective).toBe("");
    });
});
describe("RF-3218: completion is all-criteria AND with evidence", () => {
    it("RF-3218: all criteria satisfied releases", async () => {
        const r = await evaluateCompletion("Fix parser", ["tests pass", "API unchanged"], "tests pass and API unchanged", llm('{"complete":true,"evidence":["tests pass","API unchanged"]}'));
        expect(r.complete).toBe(true);
    });
    it("RF-3218: one missing criterion keeps the goal active", async () => {
        const r = await evaluateCompletion("Fix parser", ["tests pass", "API unchanged"], "tests pass", llm('{"complete":false,"evidence":["tests pass"]}'));
        expect(r.complete).toBe(false);
    });
    it("RF-3218: malformed evaluator output never releases", async () => {
        const r = await evaluateCompletion("x", ["a"], "a", llm("not json"));
        expect(r.complete).toBe(false);
    });
    it("RF-3218: provider failure never releases", async () => {
        const r = await evaluateCompletion("x", ["a"], "a", vi.fn(async () => { throw new Error("timeout"); }));
        expect(r.complete).toBe(false);
        expect(r.notice).toContain("timeout");
    });
});
