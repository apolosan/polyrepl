// RF-UX-CMD-01..05: the COMMANDS section of the /polyrepl menu.
//
// RED-first (AGENTS.md Restriction 2): written before the implementation.
//
// The COMMANDS section is the menu's primary affordance surface — it is how the
// agent discovers every /polyrepl subdomain. Three defects are covered here:
//
//   RF-UX-CMD-01  the subtitle lists the REAL backend set (no stale count)
//   RF-UX-CMD-02  every shipped subdomain is LISTED
//   RF-UX-CMD-03  the menu and the panel agree on the command set (parity)
//   RF-UX-CMD-04  no command line is wider than the terminal-friendly budget
//   RF-UX-CMD-05  the long detail is still AVAILABLE (shortened in the menu,
//                 full text kept in the catalog)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { buildPolyreplPanelModel } from "../../src/tools/polyrepl-panel.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-cmd-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
function makeFakePi() {
    const active = ["read", "bash", "polyrepl"];
    const all = active.map((name) => ({ name, sourceInfo: { source: "builtin" } }));
    return {
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
        notify: vi.fn(),
    };
}
async function menuText() {
    const pi = makeFakePi();
    let handler = async () => { };
    const api = {
        registerCommand: (_n, def) => {
            handler = def.handler;
        },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    await handler(undefined, { ui: { notify: pi.notify }, cwd: tmpDir });
    return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}
/** The COMMANDS block lines (the ones carrying the [ ] /polyrepl marker). */
function commandLines(menu) {
    return menu.split(/\r?\n/).filter((l) => /^\s*\[ \] \/polyrepl /.test(l));
}
describe("RF-UX-CMD: the COMMANDS section of the /polyrepl menu", () => {
    it("RF-UX-CMD-01: the subtitle lists the REAL backend set and no stale count", async () => {
        const menu = await menuText();
        const subtitle = menu.split(/\r?\n/).find((l) => l.startsWith("_")) ?? "";
        expect(subtitle, "subtitle line not found").not.toBe("");
        expect(subtitle).toContain("lua|python|js|julia|lisp|shell");
        // The old copy hardcoded "five languages" while SIX backends exist.
        expect(subtitle).not.toMatch(/five languages|five backends|cinco linguagens/);
    });
    it("RF-UX-CMD-02: every shipped subdomain is LISTED in COMMANDS", async () => {
        const lines = commandLines(await menuText());
        const tokens = lines.map((l) => /^\s*\[ \] \/polyrepl ([A-Za-z0-9.-]+)/.exec(l)?.[1] ?? "");
        // Every shipped subdomain must be discoverable in the menu.
        for (const subdomain of ["builtin", "extension", "lua", "python", "js", "julia", "lisp", "shell", "clm"]) {
            expect(tokens, `${subdomain} must be listed`).toContain(subdomain);
        }
        // The bare tool toggle is shipped too — it must stay discoverable.
        expect(tokens).toContain("on");
    });
    it("RF-UX-CMD-03: the menu and the panel list the SAME commands (parity)", async () => {
        const menuTokens = new Set([...(await menuText()).matchAll(/^\s*\[ \] \/polyrepl ([A-Za-z0-9.-]+)/gm)].map((m) => m[1]));
        const panelTokens = new Set(buildPolyreplPanelModel(makeFakePi())
            .pages.find((p) => p.id === "commands")
            .rows.filter((r) => r.kind === "command")
            .map((r) => r.token));
        expect([...panelTokens].sort()).toEqual([...menuTokens].sort());
    });
    it("RF-UX-CMD-04: no command line is wider than the terminal-friendly budget", async () => {
        const lines = commandLines(await menuText());
        expect(lines.length).toBeGreaterThanOrEqual(11);
        // Before the redesign the widest command line was 709 columns (the shell
        // detail alone was 653 chars) — the menu did not fit any terminal.
        for (const line of lines) {
            expect(line.length, `command line exceeds the width budget (${line.length}): ${line}`).toBeLessThanOrEqual(170);
        }
    });
    it("RF-UX-CMD-05: every listed command keeps a meaningful detail", async () => {
        const lines = commandLines(await menuText());
        for (const line of lines) {
            const detail = line.split("—")[1]?.trim() ?? "";
            expect(detail.length, `command without a detail: ${line}`).toBeGreaterThan(10);
        }
    });
});
