// tests/unit/repl/goal-store.test.ts
// RF-3219..RF-3224 — command grammar, persistence, guidance injection and join.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { goalGuideline, goalResultBlock } from "../../../src/repl/goal-state.js";
import { appendGoalEvent, clearGoal, parseGoalCommand, recallGoal, rememberGoal } from "../../../src/repl/goal-store.js";
let root = "";
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-goal-store-")); });
afterEach(() => rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 }));
function state() {
    return JSON.parse(fs.readFileSync(path.join(root, ".agent", "polyrepl-state.json"), "utf8"));
}
function goal(over = {}) {
    return { active: true, text: "Fix parser", origin: "explicit", criteria: ["tests pass", "API unchanged"], status: "active", createdAt: "2026-11-16T00:00:00Z", turnId: "t1", ...over };
}
describe("RF-3219: command grammar is narrow", () => {
    it("RF-3219: bare goal reports status", () => {
        expect(parseGoalCommand("goal")).toEqual({ kind: "goal", state: "status" });
    });
    it("RF-3219: goal <TEXT> sets an explicit objective", () => {
        expect(parseGoalCommand("goal fix parser")).toEqual({ kind: "goal", state: "set", text: "fix parser" });
    });
    it("RF-3219: goal clear|status are recognised", () => {
        expect(parseGoalCommand("goal clear")).toEqual({ kind: "goal", state: "clear" });
        expect(parseGoalCommand("goal status")).toEqual({ kind: "goal", state: "status" });
    });
    it("RF-3219: other subdomains are untouched", () => {
        expect(parseGoalCommand("learning on").kind).toBe("none");
    });
    it("RF-3219: malformed goal usage never sets state", () => {
        const cmd = parseGoalCommand("goal set");
        if (cmd.kind !== "goal")
            throw new Error("not a goal command");
        expect(cmd.state).toBe("invalid");
    });
});
describe("RF-3220: persistence uses the shared seam", () => {
    it("RF-3220: rememberGoal round-trips through the state file", () => {
        rememberGoal(goal(), root);
        expect(recallGoal(root)?.text).toBe("Fix parser");
        expect(Object.keys(state()).filter((k) => k.startsWith("__polyrepl_goal_")).length).toBe(7);
    });
    it("RF-3220: clearGoal removes only goal keys", () => {
        rememberGoal(goal(), root);
        const f = path.join(root, ".agent", "polyrepl-state.json");
        fs.writeFileSync(f, JSON.stringify({ ...state(), __polyrepl_ui_locale__: "pt-br" }));
        clearGoal(root);
        expect(state().__polyrepl_ui_locale__).toBe("pt-br");
        expect(Object.keys(state()).some((k) => k.startsWith("__polyrepl_goal_"))).toBe(false);
    });
    it("RF-3220: corrupt or missing state fails safe to ABSENT", () => {
        expect(recallGoal(root)).toBeNull();
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), "{bad");
        expect(recallGoal(root)).toBeNull();
    });
    it("RNF-3207: journal event carries a hash, never the raw objective", () => {
        appendGoalEvent(root, "goal_set", "Secret objective text", { turnId: "t1" });
        const line = fs.readFileSync(path.join(root, ".agent", "events.log"), "utf8");
        expect(line).toContain('"event":"goal_set"');
        expect(line).not.toContain("Secret objective text");
        expect(line).toMatch(/"prompt_hash":"[0-9a-f]+"/);
    });
});
describe("RF-3221/RF-3222: model-visible surfaces", () => {
    it("RF-3221: guideline names polyrepl and the verbatim objective", () => {
        const line = goalGuideline(goal());
        expect(line).toContain("polyrepl");
        expect(line).toContain("Fix parser");
    });
    it("RF-3222: result block starts with [GOAL] and lists criteria", () => {
        const block = goalResultBlock(goal());
        expect(block.startsWith("[GOAL]")).toBe(true);
        expect(block).toContain("- tests pass");
    });
});
