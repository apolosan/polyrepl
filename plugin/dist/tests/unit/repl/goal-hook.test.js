// tests/unit/repl/goal-hook.test.ts
// RF-3224 / RNF-3206 — before_agent_start goal inference boundary.
import { describe, expect, it, vi } from "vitest";
import { applyGoalBeforeAgentStart } from "../../../src/repl/goal-hook.js";
const goal = (over = {}) => ({ active: true, text: "Fix parser", origin: "inferred", criteria: ["tests pass"], status: "active", createdAt: "t", turnId: "t1", ...over });
function deps(active = null) {
    return {
        recall: () => active,
        remember: vi.fn(),
        append: vi.fn(),
        buildQuery: vi.fn(() => async () => JSON.stringify({ objective: "Fix parser", criteria: ["tests pass"], done_sentence: "done" })),
        now: () => "2026-11-16T00:00:00Z",
        turnId: () => "t2",
    };
}
describe("RF-3224: prompt-only requests infer one goal", () => {
    it("RF-3224: ABSENT + user prompt sets one INFERRED goal", async () => {
        const d = deps();
        await applyGoalBeforeAgentStart({ messageType: "user", prompt: "please fix the parser" }, d);
        expect(d.remember).toHaveBeenCalledTimes(1);
        const saved = d.remember.mock.calls[0][0];
        expect(saved.origin).toBe("inferred");
        expect(saved.text).toBe("Fix parser");
        expect(d.append).toHaveBeenCalledWith("goal_inferred", "Fix parser", expect.objectContaining({ criteria: 1 }));
    });
    it("RF-3224 (amended 2026-11-18): a new non-steering request REPLACES the ACTIVE goal", async () => {
        const d = deps(goal({ text: "Old goal" }));
        await applyGoalBeforeAgentStart({ messageType: "user", prompt: "next request" }, d);
        expect(d.buildQuery).toHaveBeenCalledTimes(1);
        expect(d.remember.mock.calls[0][0].text).toBe("Fix parser");
    });
    it("RF-3224: custom messages never fabricate a goal", async () => {
        const d = deps();
        await applyGoalBeforeAgentStart({ messageType: "custom" }, d);
        expect(d.buildQuery).not.toHaveBeenCalled();
    });
    it("RF-3224: inference failure emits goal_degraded without persisting", async () => {
        const d = deps();
        d.buildQuery = vi.fn(() => async () => { throw new Error("overloaded"); });
        await applyGoalBeforeAgentStart({ messageType: "user", prompt: "fix it" }, d);
        expect(d.remember).not.toHaveBeenCalled();
        expect(d.append).toHaveBeenCalledWith("goal_degraded", "fix it", expect.objectContaining({ cause: expect.stringContaining("overloaded") }));
    });
});
describe("RF-3224: stale goal never survives a failed re-inference", () => {
    it("RF-3224: failed inference of a new request clears the previous goal", async () => {
        const clear = vi.fn();
        const d = { ...deps(goal()), clear, buildQuery: () => async () => "not json" };
        await applyGoalBeforeAgentStart({ prompt: "brand new request" }, d);
        expect(clear).toHaveBeenCalledTimes(1);
        expect(d.remember).not.toHaveBeenCalled();
    });
    it("RF-3224: a request without prompt text leaves the current goal untouched", async () => {
        const clear = vi.fn();
        await applyGoalBeforeAgentStart({ prompt: "  " }, { ...deps(goal()), clear });
        expect(clear).not.toHaveBeenCalled();
    });
});
