// TOOLSURF-F01: lockout-prevention guard — the all-families-off case.
//
// When the user turned polyrepl OFF and explicitly turned builtins AND
// extensions OFF, the active set can end up EMPTY. The L3 invariant says the
// guard MUST re-add polyrepl (usable action surface) WITHOUT mutating the
// persisted user-intent flag.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { applyToolActivationGuard, } from "../../src/tools/builtin-toggle.js";
import { recallToolActive, rememberBuiltinUserPref, rememberExtensionUserPref, rememberToolActive, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
let tmpDir = "";
let savedCwd = "";
function makeApi() {
    const list = [];
    return {
        getActiveTools: () => [...list],
        getAllTools: () => [
            { name: "polyrepl", sourceInfo: { source: "extension" } },
            { name: "read", sourceInfo: { source: "builtin" } },
            { name: "edit", sourceInfo: { source: "builtin" } },
            { name: "some-ext-tool", sourceInfo: { source: "extension" } },
        ],
        setActiveTools: (names) => {
            list.splice(0, list.length, ...names);
        },
    };
}
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "toolsurf-f01-"));
    savedCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(savedCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
describe("TOOLSURF-F01 lockout prevention", () => {
    it("TOOLSURF-F01: all families off — guard re-adds polyrepl and keeps intent flag false", () => {
        rememberToolActive(false, tmpDir);
        rememberBuiltinUserPref(false, tmpDir);
        rememberExtensionUserPref(false, tmpDir);
        const api = makeApi();
        const notice = applyToolActivationGuard(api, tmpDir);
        expect(api.getActiveTools()).toContain("polyrepl");
        expect(recallToolActive(tmpDir)).toBe(false);
        expect(typeof notice, "guard emits a lockout notice").toBe("string");
    });
});
