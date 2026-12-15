// tests/unit/repl/goal-state.test.ts
//
// RF-3201..RF-3214 / RNF-3201..RNF-3205 — GOAL pure rules (PR1).
// Traceability maps to docs/GOAL_PLAN.html RF-GOAL-01..14 / RNF-GOAL-01..05.
import { describe, expect, it } from "vitest";
import { GOAL_STATE_KEYS, clearGoalPatch, goalGuideline, goalPatch, goalResultBlock, matchesTurnId, parseGoalState, transitionGoal, validateCriteria, validateGoalText, } from "../../../src/repl/goal-state.js";
const AT = "2026-11-16T00:00:00.000Z";
const T1 = "turn-1";
const T2 = "turn-2";
function setEvent(type = "set", overrides = {}) {
    return {
        type,
        text: "Refactor the parser without changing its API",
        origin: type === "set" ? "explicit" : "inferred",
        criteria: ["tests pass", "no public API change"],
        turnId: T1,
        at: AT,
        ...overrides,
    };
}
function active(overrides = {}) {
    return transitionGoal(null, setEvent("set", overrides));
}
describe("RF-3201: goal text validation enforces the untrusted-input contract", () => {
    it("RF-3201: trims outer whitespace and preserves internal wording", () => {
        const r = validateGoalText("  ship the fix  ");
        expect(r).toEqual({ ok: true, value: "ship the fix" });
    });
    it("RF-3201: rejects whitespace-only text", () => {
        expect(validateGoalText("   ")).toEqual({ ok: false, error: "empty" });
    });
    it("RF-3201: rejects non-string text", () => {
        expect(validateGoalText(42)).toEqual({ ok: false, error: "invalid_type" });
    });
    it("RF-3201: rejects text over 1000 UTF-8 bytes", () => {
        const s = "é".repeat(501); // 1002 bytes
        expect(validateGoalText(s)).toEqual({ ok: false, error: "too_long" });
    });
    it("RF-3201: replaces ASCII control characters with spaces", () => {
        expect(validateGoalText("ship\u0000it\u001Fnow")).toEqual({
            ok: true,
            value: "ship it now",
        });
    });
    it("RF-3201: rejects U+2028 separators that break JSONL", () => {
        expect(validateGoalText("a\u2028b")).toEqual({ ok: false, error: "unicode_separator" });
    });
    it("RF-3201: rejects reserved envelope markers in user text", () => {
        expect(validateGoalText("do it [REFLECTION] now")).toEqual({
            ok: false,
            error: "reserved_marker",
        });
    });
});
describe("RF-3202: acceptance criteria are bounded and validated", () => {
    it("RF-3202: accepts exactly eight criteria", () => {
        const r = validateCriteria(Array.from({ length: 8 }, (_, i) => "criterion " + i));
        expect(r.ok).toBe(true);
        if (r.ok)
            expect(r.value).toHaveLength(8);
    });
    it("RF-3202: rejects nine criteria", () => {
        expect(validateCriteria(Array.from({ length: 9 }, (_, i) => "c" + i))).toEqual({
            ok: false,
            error: "too_many",
        });
    });
    it("RNF-3201: rejects a criterion over 300 UTF-8 bytes", () => {
        expect(validateCriteria(["x".repeat(301)])).toEqual({ ok: false, error: "invalid_item" });
    });
    it("RF-3202: rejects non-string and empty criteria", () => {
        expect(validateCriteria([1])).toEqual({ ok: false, error: "invalid_item" });
        expect(validateCriteria(["  "])).toEqual({ ok: false, error: "invalid_item" });
    });
    it("RF-3202: rejects a reserved marker inside a criterion", () => {
        expect(validateCriteria(["emit [GOAL]"])).toEqual({ ok: false, error: "invalid_item" });
    });
    it("RNF-3203: validation accepts the exact 1000-byte boundary in one pass", () => {
        const exact = "\u00e9".repeat(500); // 1000 UTF-8 bytes
        expect(validateGoalText(exact)).toEqual({ ok: true, value: exact });
    });
});
describe("RF-3203: state patch shape is complete and reversible", () => {
    it("RF-3203: goalPatch writes all seven reserved keys with JSON criteria", () => {
        const goal = active();
        const patch = goalPatch(goal);
        expect(Object.keys(patch).sort()).toEqual([...GOAL_STATE_KEYS].sort());
        expect(patch.__polyrepl_goal_active__).toBe(true);
        expect(patch.__polyrepl_goal_text__).toBe(goal.text);
        expect(patch.__polyrepl_goal_criteria__).toBe(JSON.stringify(goal.criteria));
        expect(patch.__polyrepl_goal_origin__).toBe("explicit");
    });
    it("RF-3203: clearGoalPatch removes exactly the goal keys on serialization", () => {
        const patch = clearGoalPatch();
        expect(Object.keys(patch).sort()).toEqual([...GOAL_STATE_KEYS].sort());
        expect(JSON.stringify({ __polyrepl_ui_locale__: "en-us", ...patch })).toBe(JSON.stringify({ __polyrepl_ui_locale__: "en-us" }));
    });
    it("RF-3203: clearGoalPatch never emits null", () => {
        expect(Object.values(clearGoalPatch()).every((v) => v === undefined)).toBe(true);
    });
});
describe("RF-3204: parseGoalState fails safe on corrupt or terminal state", () => {
    it("RF-3204: returns null when the active flag is absent", () => {
        expect(parseGoalState({ __polyrepl_goal_text__: "x" })).toBeNull();
    });
    it("RF-3204: returns null for a completed state", () => {
        const raw = goalPatch(active());
        raw.__polyrepl_goal_status__ = "completed";
        expect(parseGoalState(raw)).toBeNull();
    });
    it("RF-3204: returns null when criteria JSON is corrupt", () => {
        const raw = goalPatch(active());
        raw.__polyrepl_goal_criteria__ = "{not json";
        expect(parseGoalState(raw)).toBeNull();
    });
    it("RF-3204: returns null when stored text violates the cap", () => {
        const raw = goalPatch(active());
        raw.__polyrepl_goal_text__ = "é".repeat(501);
        expect(parseGoalState(raw)).toBeNull();
    });
    it("RF-3205: parses a degraded state without injecting it", () => {
        const raw = goalPatch(active());
        raw.__polyrepl_goal_status__ = "degraded";
        const parsed = parseGoalState(raw);
        expect(parsed?.status).toBe("degraded");
        expect(goalGuideline(parsed)).toBe("");
    });
});
describe("RF-3205: set and infer transitions obey precedence", () => {
    it("RF-3205: set creates an ACTIVE explicit goal", () => {
        const g = active();
        expect(g).toMatchObject({ active: true, origin: "explicit", status: "active", turnId: T1 });
        expect(g.criteria).toEqual(["tests pass", "no public API change"]);
    });
    it("RF-3206: infer on ABSENT creates an inferred goal", () => {
        const g = transitionGoal(null, setEvent("infer"));
        expect(g.origin).toBe("inferred");
        expect(g.status).toBe("active");
    });
    it("RF-3206: infer never overwrites an ACTIVE goal", () => {
        const g1 = active();
        const g2 = transitionGoal(g1, setEvent("infer", { text: "different", turnId: T2 }));
        expect(g2).toEqual(g1);
    });
    it("RF-3205: explicit set overwrites an inferred goal", () => {
        const inferred = transitionGoal(null, setEvent("infer"));
        const explicit = transitionGoal(inferred, setEvent("set", { text: "owner wins" }));
        expect(explicit.text).toBe("owner wins");
        expect(explicit.origin).toBe("explicit");
    });
    it("RF-3201: invalid text throws before any state is produced", () => {
        expect(() => transitionGoal(null, setEvent("set", { text: "   " }))).toThrow(/RF-3201/);
    });
    it("RF-3202: invalid criteria throw before any state is produced", () => {
        expect(() => transitionGoal(null, setEvent("infer", { criteria: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }))).toThrow(/RF-3202/);
    });
});
describe("RF-3207: degraded and noncompliant states never release the goal", () => {
    it("RF-3207: degrade keeps text and criteria but marks status degraded", () => {
        const g1 = active();
        const g2 = transitionGoal(g1, { type: "degrade", turnId: T2 });
        expect(g2.status).toBe("degraded");
        expect(g2.text).toBe(g1.text);
        expect(g2.criteria).toEqual(g1.criteria);
    });
    it("RF-3207: degrade on ABSENT stays null", () => {
        expect(transitionGoal(null, { type: "degrade", turnId: T1 })).toBeNull();
    });
    it("RNF-3202: degradation never auto-completes or fabricates criteria", () => {
        const g1 = active();
        const g2 = transitionGoal(g1, { type: "degrade", turnId: T2 });
        expect(g2.status).toBe("degraded");
        expect(g2.criteria).toEqual(g1.criteria);
        expect(g2).not.toBeNull();
        expect(transitionGoal(g2, { type: "complete", turnId: "stale" })).toEqual(g2);
        expect(goalGuideline(g2)).toBe("");
    });
    it("RF-3208: noncompliance keeps ACTIVE and advances turnId", () => {
        const g1 = active();
        const g2 = transitionGoal(g1, { type: "noncompliant", turnId: T2 });
        expect(g2.status).toBe("active");
        expect(g2.turnId).toBe(T2);
    });
});
describe("RF-3209: completion and clear are gated and idempotent", () => {
    it("RF-3209: matching turnId releases the goal", () => {
        expect(transitionGoal(active(), { type: "complete", turnId: T1 })).toBeNull();
    });
    it("RNF-3204: stale turnId cannot release the goal", () => {
        const g1 = active();
        expect(transitionGoal(g1, { type: "complete", turnId: T2 })).toEqual(g1);
    });
    it("RF-3210: clear is idempotent", () => {
        const cleared1 = transitionGoal(active(), { type: "clear", turnId: T1 });
        expect(cleared1).toBeNull();
        expect(transitionGoal(cleared1, { type: "clear", turnId: T2 })).toBeNull();
    });
    it("RNF-3204: matchesTurnId rejects a stale turn and accepts ABSENT", () => {
        expect(matchesTurnId(active(), T2)).toBe(false);
        expect(matchesTurnId(active(), T1)).toBe(true);
        expect(matchesTurnId(null, T2)).toBe(true);
    });
});
describe("RF-3211: model-visible surfaces carry the verbatim goal", () => {
    it("RF-3211: guideline names polyrepl, the objective and every criterion", () => {
        const g = active();
        const line = goalGuideline(g);
        expect(line).toContain("polyrepl");
        expect(line).toContain(g.text);
        for (const c of g.criteria)
            expect(line).toContain(c);
        expect(line).toMatch(/must advance/i);
    });
    it("RF-3211: guideline is empty for degraded and ABSENT goals", () => {
        const degraded = transitionGoal(active(), { type: "degrade", turnId: T2 });
        expect(goalGuideline(degraded)).toBe("");
        expect(goalGuideline(null)).toBe("");
    });
    it("RNF-3205: the result block is a [GOAL] section with criteria", () => {
        const block = goalResultBlock(active());
        expect(block.startsWith("[GOAL]")).toBe(true);
        expect(block).toContain("Refactor the parser without changing its API");
        expect(block).toContain("- tests pass");
        expect(block).toContain("- no public API change");
    });
    it("RNF-3205: result block is empty when no ACTIVE goal exists", () => {
        const degraded = transitionGoal(active(), { type: "degrade", turnId: T2 });
        expect(goalResultBlock(degraded)).toBe("");
    });
});
describe("RF-3212..RF-3214: patch and transition side effects stay local", () => {
    it("RF-3212: transition does not mutate the previous state object", () => {
        const g1 = active();
        const snapshot = JSON.stringify(g1);
        transitionGoal(g1, { type: "degrade", turnId: T2 });
        expect(JSON.stringify(g1)).toBe(snapshot);
    });
    it("RF-3213: GOAL_STATE_KEYS is stable and has no duplicates", () => {
        expect(GOAL_STATE_KEYS).toHaveLength(7);
        expect(new Set(GOAL_STATE_KEYS).size).toBe(7);
    });
    it("RF-3214: criteria are stored as an ordered array, not a joined string", () => {
        const g = active();
        expect(Array.isArray(g.criteria)).toBe(true);
        expect(g.criteria[0]).toBe("tests pass");
    });
});
