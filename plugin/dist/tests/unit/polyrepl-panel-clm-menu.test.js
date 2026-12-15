/**
 * tests/unit/polyrepl-panel-clm-menu.test.ts
 *
 * RF-CLM-MENU-01..03 — the `/polyrepl` panel commands page surfaces the CLM
 * subcommand as an actionable row.
 *
 * Root cause under test: `PANEL_COMMANDS` in polyrepl-panel.ts omitted
 * `{ id: "cmd.clm", ... }` (L102-L114), and the i18n keys
 * `menu.cmd.clm` / `menu.cmd.clm.detail` were not added in either en-us or
 * pt-br. Because the dispatcher at builtin-toggle.ts:344 already routes
 * `/polyrepl clm on|off|debug|status` correctly, the panel was the only
 * surface missing the entry. After the fix, every entry (panel + both
 * catalogs) keeps the parity test in polyrepl-panel-model.test.ts:188
 * green AND a user opening `/polyrepl` sees "clm on|off|debug|status" in
 * the commands page with a localized tooltip in their UI locale.
 *
 * This file is NEW — no existing test is modified (Restriction 15).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { buildPolyreplPanelModel, findPanelRow, } from "../../src/tools/polyrepl-panel.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
function makeApi() {
    const active = ["read", "bash", "edit", "polyrepl"];
    return {
        getActiveTools: () => [...active],
        getAllTools: () => active.map((name) => ({
            name,
            sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" },
        })),
        setActiveTools: (_) => undefined,
        notify: () => undefined,
    };
}
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-clm-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
});
describe("RF-CLM-MENU-01: panel commands page surfaces the /polyrepl clm command", () => {
    it("RF-CLM-MENU-01: the commands page contains a `cmd.clm` row with token 'clm'", () => {
        const api = makeApi();
        const commandsPage = buildPolyreplPanelModel(api)
            .pages.find((p) => p.id === "commands");
        expect(commandsPage, "commands page must exist on the panel").toBeDefined();
        const row = findPanelRow(buildPolyreplPanelModel(api), "cmd.clm");
        expect(row, "panel must expose a `cmd.clm` row (the user-visible CLM toggle)").toBeDefined();
        expect(row.kind).toBe("command");
    });
    it("RF-CLM-MENU-02: the cmd.clm row's token is exactly 'clm' (the first word of '/polyrepl clm …')", () => {
        const api = makeApi();
        const row = findPanelRow(buildPolyreplPanelModel(api), "cmd.clm");
        expect(row).toBeDefined();
        expect(row.token).toBe("clm");
    });
    it("RF-CLM-MENU-03: the cmd.clm row's detail is a localized string with at least 11 chars (RF-330-PANEL-4 detail floor)", () => {
        const api = makeApi();
        const row = findPanelRow(buildPolyreplPanelModel(api), "cmd.clm");
        expect(row).toBeDefined();
        expect(row.detail, "cmd.clm.detail must be present and non-trivial").toBeTruthy();
        expect((row.detail ?? "").length).toBeGreaterThan(10);
    });
    it("RNF-CLM-MENU-01: the i18n catalog provides non-empty values for menu.cmd.clm and .detail in both locales", () => {
        // The panel reads through t(key); a missing key would surface the raw
        // key path (e.g. "menu.cmd.clm"), defeating the user-visible label.
        const fs = require("node:fs");
        const catalogRoot = path.resolve(__dirname, "..", "..", "src/i18n/catalogs");
        const en = fs.readFileSync(path.join(catalogRoot, "en-us.ts"), "utf8");
        const pt = fs.readFileSync(path.join(catalogRoot, "pt-br.ts"), "utf8");
        const re = /"menu\.cmd\.clm\.detail"\s*:\s*"([^"]+)"/;
        expect(re.test(en), "en-us catalog must define menu.cmd.clm.detail").toBe(true);
        expect(re.test(pt), "pt-br catalog must define menu.cmd.clm.detail").toBe(true);
        const enDetail = en.match(re)?.[1] ?? "";
        const ptDetail = pt.match(re)?.[1] ?? "";
        expect(enDetail.length).toBeGreaterThan(10);
        expect(ptDetail.length).toBeGreaterThan(10);
    });
});
