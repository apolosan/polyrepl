// tests/unit/polyrepl-state-preserve.test.ts
//
// RF-polyrepl-state-preserve-siblings: `.agent/polyrepl-state.json` is a SHARED
// Memento store. Four writers keep state in the SAME file:
//   * language hint   -> rememberLanguage()        (src/tools/polyrepl.ts, RF-CACHE)
//   * UI locale       -> rememberLocale()          (src/i18n/index.ts, RF-328)
//   * learner flag    -> rememberLearningActive()  (src/repl/learning-flag.ts, RF-630)
//   * tool-active     -> rememberToolActive()      (src/tools/polyrepl.ts, RF-189)
//
// Every writer MUST preserve the keys it does not own. rememberLanguage() used to
// rewrite the file with a single-key object, so `/polyrepl lua on` (repl-toggle.ts:58
// -> activateLanguage -> rememberLanguage) silently reset the user's locale (pt-br ->
// default en-us) and the learner flag (off -> ON). Reported by the user as "polyrepl
// loses its settings"; reproduced live on 2026-09-19 when a vitest run touching
// rememberLanguage against the real project root reduced the file to
// {"__polyrepl_last_used_language__":"python"}.
//
// Battery (S1-S10):
//   S1.  siblings preserved on a language switch
//   S2.  unknown / future keys survive (forward compatibility)
//   S3.  interleaved writers keep every key
//   S4.  repeated writes stay idempotent and update the value only
//   S5.  missing file / missing .agent dir -> created, no crash
//   S6.  corrupt file -> no throw, visible warning, valid file afterwards
//   S7.  atomic write leaves no temp file behind and a parseable state file
//   S8.  the language hint stays authoritative after the merge (no regression)
//   S9.  lua -> python -> lua keeps siblings on every transition
//   S10. the reported scenario end-to-end: locale pt-br + learner off survive a switch
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { recallLanguage, rememberLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { LOCALE_STATE_KEY, recallLocale, rememberLocale, resetLiveLocaleForTests, } from "../../src/i18n/index.js";
import { LEARNING_ACTIVE_KEY, recallLearningActive, rememberLearningActive, } from "../../src/repl/learning-flag.js";
const LANG_KEY = "__polyrepl_last_used_language__";
const TOOL_ACTIVE_KEY = "__polyrepl_tool_active__";
let tmpDir;
let statePath;
function readState() {
    return JSON.parse(fs.readFileSync(statePath, "utf8"));
}
function seedState(extra = {}) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify({ [LANG_KEY]: "python", ...extra }));
}
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-state-preserve-"));
    statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
    vi.restoreAllMocks();
});
describe("RF-polyrepl-state-preserve-siblings — rememberLanguage must merge, never clobber", () => {
    it("S1: switching language preserves the locale, learner and tool-active keys", () => {
        seedState({
            [LOCALE_STATE_KEY]: "pt-br",
            [LEARNING_ACTIVE_KEY]: false,
            [TOOL_ACTIVE_KEY]: true,
        });
        rememberLanguage("lua", tmpDir);
        const state = readState();
        expect(state[LANG_KEY]).toBe("lua");
        expect(state[LOCALE_STATE_KEY], "locale was clobbered by the language write").toBe("pt-br");
        expect(state[LEARNING_ACTIVE_KEY], "learner flag was clobbered").toBe(false);
        expect(state[TOOL_ACTIVE_KEY], "tool-active flag was clobbered").toBe(true);
    });
    it("S2: keys the language writer does not know about survive the write", () => {
        seedState({ "__future_key__": { nested: [1, 2, 3] }, skill_bundle: "polyrepl-skills" });
        rememberLanguage("python", tmpDir);
        const state = readState();
        expect(state["__future_key__"]).toEqual({ nested: [1, 2, 3] });
        expect(state["skill_bundle"]).toBe("polyrepl-skills");
    });
    it("S3: interleaved writers (locale, learner, language) keep every key", () => {
        rememberLocale("pt-br", tmpDir);
        rememberLearningActive(false, tmpDir);
        rememberLanguage("lua", tmpDir);
        rememberLearningActive(true, tmpDir);
        rememberLanguage("python", tmpDir);
        const state = readState();
        expect(state[LOCALE_STATE_KEY]).toBe("pt-br");
        expect(state[LEARNING_ACTIVE_KEY]).toBe(true);
        expect(state[LANG_KEY]).toBe("python");
    });
    it("S4: repeated writes are idempotent and only the owned key changes", () => {
        seedState({ [LOCALE_STATE_KEY]: "pt-br" });
        rememberLanguage("lua", tmpDir);
        const first = readState();
        rememberLanguage("lua", tmpDir);
        const second = readState();
        expect(second).toEqual(first);
        expect(second[LOCALE_STATE_KEY]).toBe("pt-br");
        expect(second[LANG_KEY]).toBe("lua");
    });
    it("S5: a missing file and a missing .agent directory are created, not fatal", () => {
        const freshRoot = path.join(tmpDir, "nested", "project");
        rememberLanguage("lua", freshRoot);
        const freshPath = path.join(freshRoot, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(freshPath)).toBe(true);
        expect(JSON.parse(fs.readFileSync(freshPath, "utf8"))[LANG_KEY]).toBe("lua");
    });
    it("S6: a corrupt state file is reported and rewritten as valid JSON", () => {
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(statePath, "{ this is not json");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => { });
        expect(() => rememberLanguage("python", tmpDir)).not.toThrow();
        expect(readState()[LANG_KEY]).toBe("python");
        expect(warn).toHaveBeenCalled();
    });
    it("S7: the write is atomic — no temp file left behind, file always parseable", () => {
        seedState({ [LOCALE_STATE_KEY]: "pt-br" });
        rememberLanguage("lua", tmpDir);
        const agentEntries = fs.readdirSync(path.dirname(statePath));
        expect(agentEntries, `unexpected leftovers: ${agentEntries.join(", ")}`).toEqual([
            "polyrepl-state.json",
        ]);
        expect(readState()[LOCALE_STATE_KEY]).toBe("pt-br");
    });
    it("S8: the language hint stays authoritative after the merge", () => {
        seedState({ [LOCALE_STATE_KEY]: "pt-br" });
        rememberLanguage("lua", tmpDir);
        expect(recallLanguage(tmpDir)).toBe("lua");
        rememberLanguage("python", tmpDir);
        expect(recallLanguage(tmpDir)).toBe("python");
        expect(readState()[LOCALE_STATE_KEY]).toBe("pt-br");
    });
    it("S9: every lua -> python -> lua transition keeps the siblings", () => {
        seedState({ [LOCALE_STATE_KEY]: "pt-br", [LEARNING_ACTIVE_KEY]: false });
        for (const lang of ["lua", "python", "lua"]) {
            rememberLanguage(lang, tmpDir);
            const state = readState();
            expect(state[LANG_KEY]).toBe(lang);
            expect(state[LOCALE_STATE_KEY]).toBe("pt-br");
            expect(state[LEARNING_ACTIVE_KEY]).toBe(false);
        }
    });
    it("S10: the reported scenario — locale pt-br + learner off survive a language switch", () => {
        rememberLocale("pt-br", tmpDir);
        rememberLearningActive(false, tmpDir);
        resetLiveLocaleForTests(); // force the readers to fall back to the file
        rememberLanguage("lua", tmpDir); // exactly what `/polyrepl lua on` does
        expect(recallLocale(tmpDir), "UI locale reset by the language switch").toBe("pt-br");
        expect(recallLearningActive(tmpDir), "learner flag preserved through language switch").toBe(false);
    });
});
