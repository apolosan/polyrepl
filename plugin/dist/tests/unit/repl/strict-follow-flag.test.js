// tests/unit/repl/strict-follow-flag.test.ts
//
// RF-SF-01..04 / RF-SF-07: the /polyrepl strict-follow mode.
//
// Contract under test:
//   - the mode lives in .agent/polyrepl-state.json (key __polyrepl_strict_follow__)
//     and holds TWO independent switches: reflection and recommended_actions;
//   - the DEFAULT is OFF for both (the shipped advisory notices stay the behaviour);
//   - "strict-follow on|off" flips BOTH switches, "strict-follow <target> on|off"
//     flips exactly one;
//   - a bare "strict-follow" reports the status; an invalid usage NEVER changes state;
//   - a corrupt state file fails SAFE (both OFF) and the corruption is visible.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmrf } from "../../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { effectiveStrictFollow, parseStrictFollowToggle, recallStrictFollow, rememberStrictFollow, STRICT_FOLLOW_KEY, } from "../../../src/repl/strict-follow-flag.js";
import { recallLearningActive, rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { recallReflectionActive, rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
let root = "";
let warn;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-strict-follow-"));
    // 2026-11-20 (user decision): fresh installs ship strict-follow ON; these tests pin the OFF baseline explicitly.
    rememberStrictFollow("all", false, root);
    warn = vi.spyOn(console, "warn").mockImplementation(() => { });
});
afterEach(() => {
    warn.mockRestore();
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function statePath() {
    return path.join(root, ".agent", "polyrepl-state.json");
}
function readState() {
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
}
describe("RF-SF-03: the strict-follow parser routes every documented form", () => {
    it("RF-SF-03: a bare strict-follow reports the status of both switches", () => {
        expect(parseStrictFollowToggle("strict-follow")).toEqual({
            kind: "strict-follow",
            state: "status",
            target: "all",
        });
    });
    it("RF-SF-03: strict-follow on|off targets BOTH switches", () => {
        expect(parseStrictFollowToggle("strict-follow on")).toEqual({
            kind: "strict-follow",
            state: "on",
            target: "all",
        });
        expect(parseStrictFollowToggle("strict-follow off")).toEqual({
            kind: "strict-follow",
            state: "off",
            target: "all",
        });
    });
    it("RF-SF-03: strict-follow <target> on|off targets exactly ONE switch", () => {
        expect(parseStrictFollowToggle("strict-follow reflection on")).toEqual({
            kind: "strict-follow",
            state: "on",
            target: "reflection",
        });
        expect(parseStrictFollowToggle("strict-follow recommended_actions off")).toEqual({
            kind: "strict-follow",
            state: "off",
            target: "recommended_actions",
        });
    });
    it("RF-SF-04: an unknown target or verb is reported as invalid, never toggled", () => {
        expect(parseStrictFollowToggle("strict-follow bogus on")).toEqual({
            kind: "strict-follow",
            state: "invalid",
            target: "all",
        });
        expect(parseStrictFollowToggle("strict-follow reflection maybe")).toEqual({
            kind: "strict-follow",
            state: "invalid",
            target: "reflection",
        });
    });
    it("RF-SF-04: a command of another subdomain is left untouched", () => {
        expect(parseStrictFollowToggle("learning on")).toEqual({ kind: "none" });
        expect(parseStrictFollowToggle(undefined)).toEqual({ kind: "none" });
    });
});
describe("RF-SF-07: the mode is persisted per project in the shared state file", () => {
    it("RF-SF-07: the default for an absent file is ON for both switches (fresh install, amended 2026-11-20)", () => {
        const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-strict-fresh-"));
        try {
            expect(recallStrictFollow(fresh)).toEqual({ reflection: true, recommended_actions: true });
        }
        finally {
            rmrf(fresh);
        }
    });
    it("RF-SF-01: turning the 'all' target on flips BOTH switches in one write", () => {
        rememberStrictFollow("all", true, root);
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: true });
        expect(readState()[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: true });
    });
    it("RF-SF-02: turning ONE target on leaves the other switch untouched", () => {
        rememberStrictFollow("reflection", true, root);
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: false });
        rememberStrictFollow("recommended_actions", true, root);
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: true });
        rememberStrictFollow("reflection", false, root);
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: true });
    });
    it("RF-SF-07: a writer never drops the sibling keys of the shared state file", () => {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), JSON.stringify({ __polyrepl_language__: "python", other: 1, [STRICT_FOLLOW_KEY]: { reflection: false, recommended_actions: false } }), "utf8");
        rememberStrictFollow("reflection", true, root);
        const state = readState();
        expect(state["__polyrepl_language__"]).toBe("python");
        expect(state["other"]).toBe(1);
        expect(state[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: false });
    });
    it("RF-SF-07: a corrupt state file fails SAFE (both OFF) and the corruption is visible", () => {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), "{ not json", "utf8");
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
        expect(warn).toHaveBeenCalled();
    });
});
describe("RF-SF-14: the effective strictness follows the unsupervised learner", () => {
    it("RF-SF-14: the recommendations switch is effective ONLY while the learner is ON", () => {
        rememberStrictFollow("recommended_actions", true, root);
        rememberLearningActive(false, root);
        expect(recallStrictFollow(root).recommended_actions).toBe(true);
        expect(effectiveStrictFollow(root).recommended_actions).toBe(false);
        rememberLearningActive(true, root);
        expect(effectiveStrictFollow(root).recommended_actions).toBe(true);
    });
    it("RF-SF-14: the reflection switch does not depend on the learner", () => {
        rememberStrictFollow("reflection", true, root);
        rememberLearningActive(false, root);
        expect(effectiveStrictFollow(root).reflection).toBe(true);
    });
});
// RNF-SF-05 sibling-writer battery: the shared Memento store must survive EVERY
// writer, including the degenerate JSON shapes a hand-edited or truncated file
// leaves behind (`[]`, `null`, a bare scalar). A writer may never throw, never
// silently DROP its own value, and never lose the keys it does not own — and a
// corrupt file must stay VISIBLE.
describe("RF-SF-07: every writer preserves the shared state file", () => {
    function writeRaw(raw) {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), raw, "utf8");
    }
    it("RF-SF-07: an empty JSON array is treated as corrupt, not as a state object", () => {
        writeRaw("[]");
        // The array carries no state: the reader stays advisory and the corruption is visible.
        expect(recallStrictFollow(root)).toEqual({ reflection: false, recommended_actions: false });
        rememberStrictFollow("all", true, root);
        // The value is NOT silently dropped: the file is now a valid object that holds it.
        const state = readState();
        expect(Array.isArray(state)).toBe(false);
        expect(state[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: true });
        expect(recallStrictFollow(root)).toEqual({ reflection: true, recommended_actions: true });
        expect(warn).toHaveBeenCalled();
    });
    it("RF-SF-07: a JSON null body never makes the writer throw", () => {
        writeRaw("null");
        expect(() => rememberStrictFollow("reflection", true, root)).not.toThrow();
        expect(readState()[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: false });
        expect(recallStrictFollow(root).reflection).toBe(true);
    });
    it("RF-SF-07: the learner writer keeps the strict-follow key and survives an array body", () => {
        rememberStrictFollow("all", true, root);
        rememberLearningActive(false, root);
        const state = readState();
        expect(state[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: true });
        expect(recallLearningActive(root)).toBe(false);
        writeRaw("[]");
        expect(() => rememberLearningActive(true, root)).not.toThrow();
        const after = readState();
        expect(Array.isArray(after)).toBe(false);
        expect(recallLearningActive(root)).toBe(true);
    });
    it("RF-SF-07: the reflection writer keeps every sibling key", () => {
        rememberStrictFollow("all", true, root);
        rememberLearningActive(false, root);
        rememberReflectionActive(false, root);
        const state = readState();
        expect(state[STRICT_FOLLOW_KEY]).toEqual({ reflection: true, recommended_actions: true });
        expect(state["__polyrepl_learning_active__"]).toBe(false);
        expect(recallReflectionActive(root)).toBe(false);
    });
    it("RF-SF-07: the reflection writer survives a JSON null body", () => {
        writeRaw("null");
        expect(() => rememberReflectionActive(false, root)).not.toThrow();
        const state = readState();
        expect(Array.isArray(state)).toBe(false);
        expect(state["__polyrepl_reflection_active__"]).toBe(false);
        expect(recallReflectionActive(root)).toBe(false);
    });
});
