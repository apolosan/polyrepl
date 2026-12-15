// TOOLSURF-F02: the /polyrepl menu must render exactly ONE CLM-mode row.
//
// buildMenu previously emitted two rows labelled menu.status.clm (one
// delegated-aware, one raw persisted) with possibly divergent values.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildMenu } from "../../src/tools/builtin-toggle.js";
import { t } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
let tmpDir = "";
let savedCwd = "";
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "toolsurf-f02-"));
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
function makeFakeApi() {
    const active = ["read", "polyrepl"];
    const all = [
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "polyrepl", sourceInfo: { source: "extension" } },
    ];
    return {
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
    };
}
describe("TOOLSURF-F02 menu CLM row", () => {
    it("TOOLSURF-F02: menu renders exactly one row labelled menu.status.clm", () => {
        const menu = buildMenu(makeFakeApi());
        const label = t("menu.status.clm");
        const hits = menu.split(/\r?\n/).filter((l) => l.includes(label));
        expect(hits.length, `expected 1 CLM-mode row, got ${hits.length}: ${hits.join(" || ")}`).toBe(1);
    });
});
