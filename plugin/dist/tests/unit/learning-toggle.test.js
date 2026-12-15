/**
 * RF-630/633/634/636 + RNF-631/632: the `/polyrepl learning on|off` toggle.
 *
 * The learner is OFF by default (RF-636 amended 2026-09-19: `/polyrepl learning off` is the shipped
 * default) and the user opts in at any time; the choice lives in
 * `.agent/polyrepl-state.json` (same file as the language hint and the tool-active flag, without
 * clobbering them) and the FILE is the single source of truth — no cache — so the very next
 * polyrepl invocation (and any other process) observes the new value.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEARNING_ACTIVE_KEY, recallLearningActive, rememberLearningActive, parseLearningToggle, } from "../../src/repl/learning-flag.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { rememberLanguage, recallLanguage } from "../../src/tools/polyrepl.js";
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "learn-flag-"));
}
function stateFile(root) {
    return path.join(root, ".agent", "polyrepl-state.json");
}
function readState(root) {
    return JSON.parse(fs.readFileSync(stateFile(root), "utf8"));
}
function harness(root) {
    let handler;
    const api = {
        registerCommand: (_n, opts) => {
            handler = opts.handler;
        },
    };
    const notices = [];
    const ctx = { cwd: root, ui: { notify: (m) => notices.push(m) } };
    registerPolyreplCommand(api);
    return { run: (args) => handler(args, ctx), notices };
}
describe("parseLearningToggle (RF-630)", () => {
    it("RF-630: accepts on/off in any case and with padding, and bare `learning` asks for status", () => {
        expect(parseLearningToggle("learning on")).toEqual({ kind: "learning", state: "on" });
        expect(parseLearningToggle("learning OFF")).toEqual({ kind: "learning", state: "off" });
        expect(parseLearningToggle("  learning   off  ")).toEqual({ kind: "learning", state: "off" });
        expect(parseLearningToggle("learning")).toEqual({ kind: "learning", state: "status" });
        expect(parseLearningToggle("learning  ")).toEqual({ kind: "learning", state: "status" });
    });
    it("RF-630: an unknown argument is reported as invalid instead of silently toggling", () => {
        expect(parseLearningToggle("learning maybe")).toEqual({ kind: "learning", state: "invalid" });
        expect(parseLearningToggle("learning on off")).toEqual({ kind: "learning", state: "invalid" });
    });
    it("RF-630: other subdomains are left untouched (lua/python/builtin/extension/caps/learn)", () => {
        for (const raw of ["lua on", "python off", "builtin off", "extension on", "caps", "learn status", "", "on", "off"]) {
            expect(parseLearningToggle(raw).kind, raw).toBe("none");
        }
    });
});
describe("learning flag persistence (RF-630/RF-634/RF-636/RNF-631)", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-NARR-REG: the learner is ON by default — absent file and absent key mean ON, a corrupt file still means OFF", () => {
        expect(recallLearningActive(root)).toBe(true);
        expect(recallLearningActive(path.join(root, "nonexistent"))).toBe(true);
        fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
        fs.writeFileSync(stateFile(root), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        expect(recallLearningActive(root)).toBe(true);
        fs.writeFileSync(stateFile(root), "{ corrupt");
        expect(recallLearningActive(root)).toBe(false);
    });
    it("RF-634: toggling preserves every other persisted key (language hint, tool flag, locale)", () => {
        rememberLanguage("python", root);
        rememberLearningActive(false, root);
        const after = readState(root);
        expect(after[LEARNING_ACTIVE_KEY]).toBe(false);
        expect(after.__polyrepl_last_used_language__).toBe("python");
        rememberLearningActive(true, root);
        const back = readState(root);
        expect(back[LEARNING_ACTIVE_KEY]).toBe(true);
        expect(back.__polyrepl_last_used_language__).toBe("python");
        expect(recallLanguage(root)).toBe("python");
    });
    it("RNF-631: no in-memory cache — an out-of-band write is honoured by the very next read", () => {
        expect(recallLearningActive(root)).toBe(true); // shipped default: ON
        fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
        fs.writeFileSync(stateFile(root), JSON.stringify({ [LEARNING_ACTIVE_KEY]: false }));
        expect(recallLearningActive(root)).toBe(false);
        fs.writeFileSync(stateFile(root), JSON.stringify({ [LEARNING_ACTIVE_KEY]: true }));
        expect(recallLearningActive(root)).toBe(true);
    });
    it("RF-630: the command writes the flag and reports it, in both directions", async () => {
        const h = harness(root);
        await h.run("learning off");
        expect(recallLearningActive(root)).toBe(false);
        expect(h.notices[0]).toMatch(/learning|aprendizado/i);
        expect(h.notices[0]).toMatch(/off|desativado/i);
        await h.run("learning on");
        expect(recallLearningActive(root)).toBe(true);
        expect(h.notices[1]).toMatch(/on|ativado/i);
        expect(h.notices).toHaveLength(2);
    });
    it("RF-633: bare `/polyrepl learning` reports the current state without changing it", async () => {
        const h = harness(root);
        await h.run("learning");
        expect(recallLearningActive(root)).toBe(true);
        expect(h.notices[0]).toMatch(/on|ativado/i);
        await h.run("learning off");
        await h.run("learning");
        expect(recallLearningActive(root)).toBe(false);
        expect(h.notices[2]).toMatch(/off|desativado/i);
    });
    it("RF-630: an invalid argument explains the usage and leaves the state untouched", async () => {
        const h = harness(root);
        await h.run("learning off");
        await h.run("learning maybe");
        expect(recallLearningActive(root)).toBe(false);
        expect(h.notices[1]).toMatch(/learning on\|off|usage/i);
    });
    it("RF-632: the notices are ASCII (envelope/UI safe) and carry no path leakage beyond the toggle", async () => {
        const h = harness(root);
        await h.run("learning off");
        await h.run("learning on");
        for (const notice of h.notices) {
            expect(/^[\x20-\x7e]*$/.test(notice), notice).toBe(true);
        }
    });
});
// RF-2005/RF-2007 (v3): parametrizable learner knobs — top-k / min-samples.
import { clampTopK, clampMinSamples, recallLearningTopK, recallLearningMinSamples, rememberLearningKnob, TOP_K_KEY, MIN_SAMPLES_KEY, TOP_K_DEFAULT, MIN_SAMPLES_DEFAULT, } from "../../src/repl/learning-flag.js";
describe("parseLearningToggle knobs (RF-2005/RF-2007)", () => {
    it("RF-2007: parses `learning top-k <N>` and `learning min-samples <N>` with aliases", () => {
        expect(parseLearningToggle("learning top-k 5")).toEqual({ kind: "learning", state: "top-k", value: 5 });
        expect(parseLearningToggle("learning topk 2")).toEqual({ kind: "learning", state: "top-k", value: 2 });
        expect(parseLearningToggle("learning min-samples 25")).toEqual({ kind: "learning", state: "min-samples", value: 25 });
        expect(parseLearningToggle("learning min_samples 7")).toEqual({ kind: "learning", state: "min-samples", value: 7 });
    });
    it("RF-2007: a non-integer knob argument is invalid, never silently coerced", () => {
        for (const raw of ["learning top-k abc", "learning top-k 3.5", "learning min-samples x", "learning min-samples -"]) {
            expect(parseLearningToggle(raw), raw).toEqual({ kind: "learning", state: "invalid" });
        }
    });
    it("RF-2007: unknown three-token verbs stay invalid", () => {
        expect(parseLearningToggle("learning foo 3")).toEqual({ kind: "learning", state: "invalid" });
    });
});
describe("learner knob clamping (RF-2005/RF-2007)", () => {
    it("RF-2007/RF-2024: top-K clamps to [1, 7] and defaults to 3 when unparsable", () => {
        expect(clampTopK(0)).toBe(1);
        expect(clampTopK(99)).toBe(7);
        expect(clampTopK(4)).toBe(4);
        expect(clampTopK("abc")).toBe(TOP_K_DEFAULT);
        expect(clampTopK(undefined)).toBe(TOP_K_DEFAULT);
    });
    it("RF-2005: min-samples clamps to [5, 500] and defaults to 20 when unparsable", () => {
        expect(clampMinSamples(1)).toBe(5);
        expect(clampMinSamples(9000)).toBe(500);
        expect(clampMinSamples(30)).toBe(30);
        expect(clampMinSamples("abc")).toBe(MIN_SAMPLES_DEFAULT);
        expect(clampMinSamples(null)).toBe(MIN_SAMPLES_DEFAULT);
    });
});
describe("learner knob persistence (RF-2005/RF-2007/RF-634)", () => {
    let root;
    beforeEach(() => {
        root = tmpRoot();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
    it("RF-2007: knob defaults apply on a fresh project", () => {
        expect(recallLearningTopK(root)).toBe(TOP_K_DEFAULT);
        expect(recallLearningMinSamples(root)).toBe(MIN_SAMPLES_DEFAULT);
    });
    it("RF-2007: persist + recall round-trips and clamps on write", () => {
        expect(rememberLearningKnob(TOP_K_KEY, 6, root)).toBe(6);
        expect(recallLearningTopK(root)).toBe(6);
        expect(rememberLearningKnob(TOP_K_KEY, 99, root)).toBe(7);
        expect(recallLearningTopK(root)).toBe(7);
    });
    it("RF-634: writing a knob preserves the learner flag, the language hint and the other knob", () => {
        rememberLanguage("python", root);
        rememberLearningActive(true, root);
        rememberLearningKnob(MIN_SAMPLES_KEY, 12, root);
        rememberLearningKnob(TOP_K_KEY, 2, root);
        const state = readState(root);
        expect(state[TOP_K_KEY]).toBe(2);
        expect(state[MIN_SAMPLES_KEY]).toBe(12);
        expect(state[LEARNING_ACTIVE_KEY]).toBe(true);
        expect(state.__polyrepl_last_used_language__).toBe("python");
        expect(recallLanguage(root)).toBe("python");
    });
    it("RF-2007: an out-of-band knob write is honoured by the very next read (file is the truth)", () => {
        fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
        fs.writeFileSync(stateFile(root), JSON.stringify({ [TOP_K_KEY]: 6, [MIN_SAMPLES_KEY]: 9 }));
        expect(recallLearningTopK(root)).toBe(6);
        expect(recallLearningMinSamples(root)).toBe(9);
    });
});
