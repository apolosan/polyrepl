// TOOLSURF-F03: the panel CLM readouts must be delegation-aware.
//
// The text menu renders "pi-clm (delegated)" via detectClmProvider() when
// pi-clm owns the domain; the panel used the raw persisted flag and showed a
// stale on/off. Uses the EXISTING detectClmProvider export (signature
// untouched) — the env override forces the pi-clm owner deterministically.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPolyreplPanelModel, findPanelRow, } from "../../src/tools/polyrepl-panel.js";
import { resetClmProviderCacheForTests } from "../../src/clm/provider.js";
import { t } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
let tmpDir = "";
let savedCwd = "";
let savedProvider;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "toolsurf-f03-"));
    savedCwd = process.cwd();
    process.chdir(tmpDir);
    savedProvider = process.env.POLYREPL_CLM_PROVIDER;
    process.env.POLYREPL_CLM_PROVIDER = "pi-clm";
    resetClmProviderCacheForTests();
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
afterEach(() => {
    if (savedProvider === undefined)
        delete process.env.POLYREPL_CLM_PROVIDER;
    else
        process.env.POLYREPL_CLM_PROVIDER = savedProvider;
    resetClmProviderCacheForTests();
    process.chdir(savedCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
function makeApi() {
    const active = ["polyrepl"];
    return {
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => [{ name: "polyrepl", sourceInfo: { source: "extension" } }]),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
    };
}
describe("TOOLSURF-F03 panel CLM delegation", () => {
    it("TOOLSURF-F03: pi-clm owner — panel renders the delegated CLM label", () => {
        const model = buildPolyreplPanelModel(makeApi(), { projectRoot: tmpDir });
        const mode = findPanelRow(model, "status.clm.mode");
        expect(mode?.value).toBe(t("menu.status.clmDelegated"));
    });
});
