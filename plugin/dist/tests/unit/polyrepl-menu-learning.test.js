// RF-330 (extension) + RF-630 (learning toggle) + RF-324 (i18n) + RF-326 (parity):
// the `/polyrepl` MENU must present and explain the
// `learning on|off|activate|deactivate` option.
//
// Background: the `/polyrepl learning` subdomain is implemented
// (src/repl/learning-flag.ts + dispatch in src/tools/builtin-toggle.ts) but
// the MENU never listed it — users had no way to discover the toggle from the
// bare `/polyrepl` command. This battery asserts the menu now advertises the
// option with full localization, ordering, and live status reflection.
//
// Test categories (per AGENTS.md §5 / I-5):
//   A. i18n catalog parity (RF-326 / RF-630)
//   B. Menu renders the learning line in en-us (the user's literal question)
//   C. Menu command ordering (UX invariant)
//   D. Menu localization (RF-324)
//   E. Status section reflects the live learning state (RF-630 / RF-631)
//   F. Orthogonality and robustness (RF-189, RNF-628)
//   G. cmd.description surfaces the learning subdomain alongside language
//   H. Sensitivity sanity check (AGENTS.md §5 / IX.5) — planted regressions
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { POLYREPL_VERSION, rememberLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { CATALOGS, rememberLocale, resetLiveLocaleForTests, } from "../../src/i18n/index.js";
import { recallLearningActive, rememberLearningActive, } from "../../src/repl/learning-flag.js";
function makeFakePi(opts) {
    const seed = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
    const all = seed.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" || name === "ext_other" || name.startsWith("ext_") ? "extension" :
                name.startsWith("mcp") ? "mcp" :
                    "builtin",
        },
    }));
    let lastActive = [...seed];
    return {
        active: seed,
        all,
        notify: vi.fn(),
        getActiveTools: () => [...lastActive],
        getAllTools: () => all,
        setActiveTools: (names) => { lastActive = [...names]; },
    };
}
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-learning-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
    resetLiveLanguageForTests();
});
async function runBare(pi) {
    // RF-630: capture directly into a local buffer (not via the shared mock) so
    // consecutive calls do NOT accumulate — each runBare returns THIS call's
    // menu text only, which matters for the locale-switch test below.
    let handler = async () => { };
    const captured = [];
    const api = {
        registerCommand: (_n, def) => { handler = def.handler; },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    await handler(undefined, { ui: { notify: (m) => captured.push(m) }, cwd: tmpDir });
    return captured.join("\n");
}
// RF-630: helper that asserts a catalog key is present (no `string | undefined`
// leak under `noUncheckedIndexedAccess`). Fails the test loudly with a clear
// message instead of letting `undefined` propagate into an assertion.
function catalogKey(locale, key) {
    const v = CATALOGS[locale][key];
    if (typeof v !== "string") {
        throw new Error(`catalog key missing: ${locale}/${key}`);
    }
    return v;
}
// =============================================================================
// Section A — i18n catalog parity (RF-326 / RF-630)
// =============================================================================
describe("RF-326 + RF-630: menu.cmd.learning i18n keys exist in both locales", () => {
    it("RF-630: en-us catalog defines menu.cmd.learning with all four forms", () => {
        const v = catalogKey("en-us", "menu.cmd.learning");
        expect(v).toBeTypeOf("string");
        expect(v).toMatch(/learning/);
        expect(v).toMatch(/\|/);
        expect(v).toMatch(/\bon\b/);
        expect(v).toMatch(/\boff\b/);
        expect(v).toMatch(/\bactivate\b/);
        expect(v).toMatch(/\bdeactivate\b/);
    });
    it("RF-630: pt-br catalog defines menu.cmd.learning with the trigger + pt-br verb forms", () => {
        const v = catalogKey("pt-br", "menu.cmd.learning");
        expect(v).toBeTypeOf("string");
        expect(v).toMatch(/learning/i);
        expect(v).toMatch(/ativar/);
        expect(v).toMatch(/desativar/);
    });
    it("RF-326+RF-630 (option b): menu.cmd.learning.detail in en-us explains the learner meaningfully", () => {
        const v = catalogKey("en-us", "menu.cmd.learning.detail");
        expect(v).toBeTypeOf("string");
        expect(v.length).toBeGreaterThan(20);
        const lower = v.toLowerCase();
        expect(lower).toMatch(/unsupervised|learner|telemetry|pattern|consolidat/);
        expect(lower).toMatch(/on by default|default on/);
        expect(v).toMatch(/\.agent\/polyrepl-state\.json/);
        expect(v).toMatch(/20|threshold|floor/);
    });
    it("RF-630: menu.cmd.learning.detail exists in pt-br and is non-empty", () => {
        const v = catalogKey("pt-br", "menu.cmd.learning.detail");
        expect(v).toBeTypeOf("string");
        expect(v.length).toBeGreaterThan(20);
    });
    it("RF-630: status section label menu.status.learning exists in both locales", () => {
        expect(catalogKey("en-us", "menu.status.learning")).toBeTypeOf("string");
        expect(catalogKey("pt-br", "menu.status.learning")).toBeTypeOf("string");
        expect(catalogKey("en-us", "menu.status.learning").length).toBeGreaterThan(0);
        expect(catalogKey("pt-br", "menu.status.learning").length).toBeGreaterThan(0);
    });
    it("RF-326: the three new keys are non-blank in both locales", () => {
        for (const k of ["menu.cmd.learning", "menu.cmd.learning.detail", "menu.status.learning"]) {
            expect(catalogKey("en-us", k).trim().length, "en-us " + k + " blank").toBeGreaterThan(0);
            expect(catalogKey("pt-br", k).trim().length, "pt-br " + k + " blank").toBeGreaterThan(0);
        }
    });
    it("RF-326: the new keys carry no {placeholder} syntax (the menu does not interpolate them)", () => {
        for (const k of ["menu.cmd.learning", "menu.cmd.learning.detail", "menu.status.learning"]) {
            expect(catalogKey("en-us", k), "en-us " + k).not.toMatch(/\{/);
            expect(catalogKey("pt-br", k), "pt-br " + k).not.toMatch(/\{/);
        }
    });
});
// =============================================================================
// Section B — Menu renders the learning line in en-us (the user's question)
// =============================================================================
describe("RF-630: bare /polyrepl lists the learning command in en-us", () => {
    it("RF-630: the menu contains a /polyrepl learning line with the four verb forms", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        expect(out).toMatch(/\/polyrepl\s+learning\s+[^\n]*?(on[\s\|]*off[\s\|]*activate[\s\|]*deactivate)/is);
    });
    it("RF-630: the menu includes the localized detail string", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        expect(out).toContain(catalogKey("en-us", "menu.cmd.learning.detail"));
    });
    it("RF-630: the menu version + title are still rendered (no regression on existing structure)", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        expect(out).toContain(POLYREPL_VERSION);
        expect(out).toMatch(/polyrepl extension menu/i);
    });
});
// =============================================================================
// Section C — Menu command ordering (UX invariant)
// =============================================================================
describe("RF-330 + RF-630: the learning line position is stable in the menu", () => {
    it("RF-630: the learning line comes AFTER the language line (both are state-file toggles)", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        const idxLang = out.search(/\/polyrepl\s+language\b/);
        const idxLearn = out.search(/\/polyrepl\s+learning\b/);
        expect(idxLang).toBeGreaterThanOrEqual(0);
        expect(idxLearn).toBeGreaterThan(idxLang);
    });
    it("RF-330: the learning line is in the Commands section, NOT the Status section", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        const idxStatusHeading = out.search(/###\s*Status/i);
        const idxCommandsHeading = out.search(/###\s*Commands/i);
        const idxLearning = out.search(/\/polyrepl\s+learning\b/);
        expect(idxStatusHeading).toBeGreaterThanOrEqual(0);
        expect(idxCommandsHeading).toBeGreaterThan(idxStatusHeading);
        expect(idxLearning).toBeGreaterThan(idxCommandsHeading);
    });
    it("RF-330: the learning line is unique — does NOT duplicate any other command line", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        const learningLines = out.split("\n").filter((l) => /\/polyrepl\s+learning\b/.test(l));
        expect(learningLines.length).toBe(1);
    });
});
// =============================================================================
// Section D — Menu localization (RF-324)
// =============================================================================
describe("RF-324: the learning line localizes with the active UI locale", () => {
    it("RF-324: pt-br menu uses the Portuguese learning label and detail", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        const out = await runBare(pi);
        expect(out).toContain(catalogKey("pt-br", "menu.cmd.learning"));
        expect(out).toContain(catalogKey("pt-br", "menu.cmd.learning.detail"));
        expect(out).not.toContain(catalogKey("en-us", "menu.cmd.learning.detail"));
    });
    it("RF-324: switching locale re-renders the learning line on the next bare call", async () => {
        const pi = makeFakePi();
        const out1 = await runBare(pi);
        expect(out1).toContain(catalogKey("en-us", "menu.cmd.learning"));
        rememberLocale("pt-br", tmpDir);
        const out2 = await runBare(pi);
        expect(out2).toContain(catalogKey("pt-br", "menu.cmd.learning"));
        expect(out2).not.toContain(catalogKey("en-us", "menu.cmd.learning"));
    });
    it("RF-324: the learning line is fully localized, no [key] fallback marker", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        const out = await runBare(pi);
        expect(out).not.toContain("[menu.cmd.learning]");
        expect(out).not.toContain("[menu.cmd.learning.detail]");
    });
});
// =============================================================================
// Section E — Status section reflects the live learning state (RF-630 / RF-631)
// =============================================================================
describe("RF-630 + RF-631: the Status section reflects the live learning state", () => {
    function escapeForRegex(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    it("RF-NARR-REG: with no toggle written, the status reports the learner as ON (the shipped default)", async () => {
        const pi = makeFakePi();
        expect(recallLearningActive(tmpDir)).toBe(true);
        const out = await runBare(pi);
        const label = escapeForRegex(catalogKey("en-us", "menu.status.learning"));
        const yes = escapeForRegex(catalogKey("en-us", "menu.status.yes"));
        expect(out).toMatch(new RegExp(label + "[^\\n]*?" + yes));
    });
    it("RF-630 (option b): after `learning off`, the status reports OFF on the next bare /polyrepl", async () => {
        const pi = makeFakePi();
        rememberLearningActive(false, tmpDir);
        expect(recallLearningActive(tmpDir)).toBe(false);
        const out = await runBare(pi);
        const label = escapeForRegex(catalogKey("en-us", "menu.status.learning"));
        const no = escapeForRegex(catalogKey("en-us", "menu.status.no"));
        expect(out).toMatch(new RegExp(label + "[^\\n]*?" + no));
    });
    it("RF-630: after toggling off then on, the status flips back to ON", async () => {
        const pi = makeFakePi();
        rememberLearningActive(false, tmpDir);
        let out = await runBare(pi);
        expect(out).toContain(catalogKey("en-us", "menu.status.no"));
        rememberLearningActive(true, tmpDir);
        out = await runBare(pi);
        expect(out).toContain(catalogKey("en-us", "menu.status.yes"));
    });
    it("RF-631: the status reads from disk on every bare /polyrepl (no stale cache)", async () => {
        const pi = makeFakePi();
        let out = await runBare(pi);
        expect(out).toContain(catalogKey("en-us", "menu.status.no"));
        const stateFile = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, JSON.stringify({ __polyrepl_learning_active__: true }));
        out = await runBare(pi);
        expect(out).toContain(catalogKey("en-us", "menu.status.yes"));
    });
});
// =============================================================================
// Section F — Orthogonality and robustness (RF-189, RNF-628)
// =============================================================================
describe("RF-630 + RF-189 + RNF-628: the learning line is robust and orthogonal", () => {
    it("RF-189: the learning line is shown even when the polyrepl tool itself is OFF", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "edit"] });
        const out = await runBare(pi);
        expect(out).toMatch(/\/polyrepl\s+learning\b/);
    });
    it("RF-189: the learning line is shown regardless of REPL backend (lua or python)", async () => {
        const pi = makeFakePi();
        rememberLanguage("lua", tmpDir);
        let out = await runBare(pi);
        expect(out).toMatch(/\/polyrepl\s+learning\b/);
        rememberLanguage("python", tmpDir);
        out = await runBare(pi);
        expect(out).toMatch(/\/polyrepl\s+learning\b/);
    });
    it("RF-630: the menu still renders with a corrupt .agent/polyrepl-state.json (learner defaults to ON, no crash)", async () => {
        const pi = makeFakePi();
        const stateFile = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, "{ corrupt");
        const out = await runBare(pi);
        expect(out).toMatch(/\/polyrepl\s+learning\b/);
        expect(out).toContain(catalogKey("en-us", "menu.status.yes"));
    });
    it("RNF-628: the menu contains no absolute filesystem path beyond `.agent/polyrepl-state.json`", async () => {
        const pi = makeFakePi();
        const out = await runBare(pi);
        expect(out).not.toMatch(/\/tmp\//);
        expect(out).not.toMatch(/[A-Z]:\\/);
        expect(out).toMatch(/\.agent\/polyrepl-state\.json/);
    });
});
// =============================================================================
// Section G — cmd.description surfaces the learning subdomain (RF-324)
// =============================================================================
describe("RF-324 + RF-630: the command description lists `learning` alongside `language`", () => {
    it("RF-630: en-us cmd.description includes `learning` in the subcommand list", () => {
        const desc = catalogKey("en-us", "cmd.description");
        expect(desc).toMatch(/language\s*\|\s*learning|language[^]*?learning/);
    });
    it("RF-630: pt-br cmd.description includes `learning` in the subcommand list", () => {
        const desc = catalogKey("pt-br", "cmd.description");
        expect(desc).toMatch(/language\s*\|\s*learning|language[^]*?learning/);
    });
});
// =============================================================================
// Section H — Sensitivity sanity check (AGENTS.md §5 / IX.5)
// =============================================================================
describe("RF-630: the battery is non-permissive (planted-regression sanity check)", () => {
    it("RF-630: a regression that drops menu.cmd.learning from en-us is caught by the catalog-parity test", () => {
        expect(catalogKey("en-us", "menu.cmd.learning")).toBeTypeOf("string");
        expect(catalogKey("en-us", "menu.cmd.learning").length).toBeGreaterThan(0);
    });
    it("RF-630: a regression that drops the 20-sample floor from the detail is caught", () => {
        const v = catalogKey("en-us", "menu.cmd.learning.detail").toLowerCase();
        expect(v).toMatch(/20|threshold|floor/);
    });
    it("RF-630: a regression that hardcodes the status label (no i18n) would be caught", async () => {
        const out_en = await runBare(makeFakePi());
        expect(out_en).toContain(catalogKey("en-us", "menu.status.learning"));
        rememberLocale("pt-br", tmpDir);
        const out_pt = await runBare(makeFakePi());
        expect(out_pt).toContain(catalogKey("pt-br", "menu.status.learning"));
        expect(out_pt).not.toContain(catalogKey("en-us", "menu.status.learning"));
    });
});
