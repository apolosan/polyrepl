// tests/unit/repl/goal-review-fixes.test.ts
// RF-3215..RF-3224 — regressions found in the goal code review.
import { describe, expect, it, vi } from "vitest";
import { applyGoalBeforeAgentStart } from "../../../src/repl/goal-hook.js";
import { evaluateCompletion } from "../../../src/repl/goal-inference.js";
import { attachGoalToResult, finalizeGoalTurn } from "../../../src/repl/goal-runtime.js";
import { clipBytes, goalResultBlock, validateCriteria } from "../../../src/repl/goal-state.js";
import { parseGoalCommand } from "../../../src/repl/goal-store.js";
const goal = { active: true, text: "Fix parser", origin: "explicit", criteria: ["tests pass"], status: "active", createdAt: "t", turnId: "t1" };
const llm = (s) => vi.fn(async () => s);
describe("RF-3224: pi events carry no messageType", () => {
    it("RF-3224: an event with only a prompt still infers a goal", async () => {
        const remember = vi.fn();
        await applyGoalBeforeAgentStart({ prompt: "fix the parser" }, {
            recall: () => null, remember, append: vi.fn(),
            buildQuery: () => async () => JSON.stringify({ objective: "Fix parser", criteria: ["tests pass"] }),
        });
        expect(remember).toHaveBeenCalledTimes(1);
    });
});
describe("RF-3218: completion is grounded in real output, not in the injected block", () => {
    it("RF-3218: evidence quoted from criteria but absent from turn output never releases", async () => {
        const r = await evaluateCompletion("o", ["tests pass"], "script ok", llm('{"complete":true,"evidence":["tests pass"]}'));
        expect(r.complete).toBe(false);
    });
    it("RF-3218: prose criteria release when quoted evidence is in the output", async () => {
        const r = await evaluateCompletion("o", ["parser handles empty input"], "12 passed, 0 failed", llm('{"complete":true,"evidence":["12 passed"]}'));
        expect(r.complete).toBe(true);
    });
    it("RF-3218: complete:true with no evidence never releases", async () => {
        expect((await evaluateCompletion("o", [], "x", llm('{"complete":true,"evidence":[]}'))).complete).toBe(false);
    });
});
describe("RF-3222: [GOAL] block is visible and localizable", () => {
    it("RF-3222: label is configurable (localized OBJETIVO)", () => {
        expect(goalResultBlock(goal, "OBJETIVO")).toContain("[OBJETIVO]");
        expect(attachGoalToResult([{ type: "text", text: "ok" }], goal, "OBJETIVO")[0].text).toContain("[OBJETIVO]");
    });
});
describe("RF-3223: finalization is best-effort", () => {
    it("RF-3223: a throwing clear() does not propagate", async () => {
        const q = llm('{"complete":true,"evidence":["tests pass"]}');
        const r = await finalizeGoalTurn(goal, "tests pass", { query: q, clear: () => { throw new Error("EROFS"); }, append: vi.fn() });
        expect(r.released).toBe(false);
        expect(r.notice).toContain("EROFS");
    });
});
describe("RF-3202: explicit criterion stays within the byte cap", () => {
    it.each(["ã".repeat(500), "😀".repeat(200)])("RF-3202: clipped multibyte goal validates", (text) => {
        const clipped = clipBytes(text, 240);
        expect(Buffer.byteLength(clipped)).toBeLessThanOrEqual(240);
        expect(validateCriteria(["objective satisfied: " + clipped]).ok).toBe(true);
    });
});
describe("RF-3219: command grammar", () => {
    it("RF-3219: 'goal set <text>' sets the text without the verb", () => {
        expect(parseGoalCommand("goal set refactor the parser")).toEqual({ kind: "goal", state: "set", text: "refactor the parser" });
    });
    it("RF-3219: 'goal clear the cache' is a goal, not a clear", () => {
        expect(parseGoalCommand("goal clear the cache")).toEqual({ kind: "goal", state: "set", text: "clear the cache" });
    });
});
