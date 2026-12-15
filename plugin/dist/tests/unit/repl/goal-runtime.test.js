// tests/unit/repl/goal-runtime.test.ts
// RF-3222/RF-3223 — tool-result visibility and completion release.
import { describe, expect, it, vi } from "vitest";
import { attachGoalToResult, finalizeGoalTurn } from "../../../src/repl/goal-runtime.js";
const goal = (over = {}) => ({ active: true, text: "Fix parser", origin: "explicit", criteria: ["tests pass"], status: "active", createdAt: "t", turnId: "t1", ...over });
const content = [{ type: "text", text: "script ok" }];
describe("RF-3222: every ACTIVE turn exposes the goal", () => {
    it("RF-3222: result block is appended verbatim", () => {
        const out = attachGoalToResult(content, goal());
        expect(out[0].text).toContain("script ok");
        expect(out[0].text).toContain("[GOAL]");
        expect(out[0].text).toContain("Fix parser");
    });
    it("RF-3222: ABSENT goal leaves content untouched", () => {
        expect(attachGoalToResult(content, null)).toEqual(content);
    });
});
describe("RF-3223: completion releases once, drift keeps ACTIVE", () => {
    it("RF-3223: matching all criteria clears keys and emits one event", async () => {
        const clear = vi.fn();
        const append = vi.fn();
        const query = vi.fn(async () => JSON.stringify({ complete: true, evidence: ["tests pass"] }));
        const r = await finalizeGoalTurn(goal(), "tests pass", { query, clear, append, now: () => "ts" });
        expect(r.released).toBe(true);
        expect(clear).toHaveBeenCalledTimes(1);
        expect(append).toHaveBeenCalledWith("goal_completed", "Fix parser", expect.any(Object));
    });
    it("RF-3223: incomplete criteria keep goal and emit noncompliance", async () => {
        const clear = vi.fn();
        const append = vi.fn();
        const query = vi.fn(async () => JSON.stringify({ complete: false, evidence: [] }));
        const r = await finalizeGoalTurn(goal(), "no evidence", { query, clear, append, now: () => "ts" });
        expect(r.released).toBe(false);
        expect(clear).not.toHaveBeenCalled();
        expect(append).toHaveBeenCalledWith("goal_noncompliant", "Fix parser", expect.any(Object));
    });
    it("RNF-3206: null goal makes no evaluator call", async () => {
        const query = vi.fn(async () => "{}");
        const r = await finalizeGoalTurn(null, "x", { query, clear: vi.fn(), append: vi.fn(), now: () => "ts" });
        expect(query).not.toHaveBeenCalled();
        expect(r.released).toBe(false);
    });
});
