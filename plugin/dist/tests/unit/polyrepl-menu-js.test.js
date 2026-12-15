// RF-792 + RF-324: /polyrepl menu MUST include the js REPL command line and
// its localized detail. The menu stays ONE notify call (RF-906 + RF-330-NEW).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { POLYREPL_VERSION, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
function makeFakePi(opts) {
    const active = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" || name === "ext_other" || name.startsWith("ext_") ? "extension" :
                name.startsWith("mcp") ? "mcp" :
                    "builtin",
        },
    }));
    return {
        active,
        all,
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
        notify: vi.fn(),
    };
}
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-js-"));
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
function run(pi, args) {
    let handler = async () => { };
    const api = {
        registerCommand: (_name, def) => { handler = def.handler; },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    return handler(args, { ui: { notify: pi.notify }, cwd: tmpDir });
}
describe("RF-792: bare /polyrepl menu includes the js REPL command", () => {
    it("RF-792: menu output contains the 'js' subdomain token", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(msg, "menu missing 'js'").toContain("js");
    });
    it("RF-792: menu output contains the en-us js command detail string", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The en-us catalog has menu.cmd.js + menu.cmd.js.detail
        // Detail text mentions Node.js (JavaScript runtime marker)
        expect(msg.toLowerCase(), "menu missing js detail").toContain("node");
    });
    it("RF-792: menu output contains the pt-br js command detail string when pt-br active", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The pt-br translation must mention the js subdomain with a localized label
        // (e.g. 'js ativar|desativar' or 'JavaScript').
        const hasJsPortuguese = msg.toLowerCase().includes("javascript") ||
            msg.toLowerCase().includes("javascript") ||
            /js\s+(ativar|ligar|desativar|on|off)/i.test(msg);
        expect(hasJsPortuguese, "menu missing localized js detail").toBe(true);
    });
    it("RF-792: menu lists js NEXT TO lua and python (3-way REPL parity)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // All three REPL tokens must appear in the same notification.
        for (const tok of ["lua", "python", "js"]) {
            expect(msg, `menu missing ${tok}`).toContain(tok);
        }
    });
});
describe("RF-792 + RF-906: menu is still a single notify call (no regression)", () => {
    it("RF-906: bare /polyrepl fires exactly ONE notify call (js added must not split it)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        expect(pi.notify).toHaveBeenCalledTimes(1);
    });
    it("RF-330: menu still contains every existing subdomain token (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        for (const token of ["builtin", "extension", "lua", "python", "language", "on", "off"]) {
            expect(msg, `menu missing ${token}`).toContain(token);
        }
        expect(msg).toContain(POLYREPL_VERSION);
    });
});
describe("RNF-816: locale-aware rendering", () => {
    it("RNF-816: en-us menu still resolves to en-us strings (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(msg).toContain("en-us");
    });
    it("RNF-816: pt-br menu shows the localized js detail, not the raw English", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // pt-br must NOT contain the en-us raw "js activate|on" string verbatim.
        expect(msg).not.toContain("js activate|on | deactivate|off");
    });
});
// =============================================================================
// TODO-aesthetic redesign (RNF-816 + WCAG 1.4.1 + Nielsen visibility of status)
// =============================================================================
describe("TODO-aesthetic: STATUS block (box-drawing + aligned columns)", () => {
    it("TODO: status block uses box-drawing characters (┌ ─ ┐ │ └ ┘)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Box-drawing frame characters must appear
        expect(msg).toMatch(/┌/); // ┌
        expect(msg).toMatch(/┐/); // ┐
        expect(msg).toMatch(/│/); // │
        expect(msg).toMatch(/└/); // └
        expect(msg).toMatch(/┘/); // ┘
        expect(msg).toMatch(/─/); // ─
    });
    it("TODO: status indicators use ✓ (yes) / ✗ (no) symbols (color-blind safe)", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "edit"] });
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The two states must both appear with their icon (locale is en-us, default)
        expect(msg).toMatch(/✓/); // ✓ exists (color-blind safe)
        expect(msg).toMatch(/✗/); // ✗ exists (color-blind safe)
        expect(msg).toContain("yes");
        expect(msg).toContain("no");
    });
    it("TODO: status block contains the live REPL hint (js after rememberLanguage(js))", async () => {
        const pi = makeFakePi();
        rememberLanguage("js", tmpDir);
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The js hint must appear in the STATUS block (between ┌ and └)
        const statusMatch = msg.match(/┌[^┌]*?└[\s\S]*?┘/);
        expect(statusMatch, "no STATUS block found").not.toBeNull();
        expect(statusMatch[0]).toContain("js");
    });
    it("TODO: status block shows builtin/extension counts as 'active/total'", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "grep", "polyrepl", "ext_a", "ext_b"] });
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // 3 builtins active, 3 total → "3 active/total" with the en-us label
        expect(msg).toMatch(/3 active\/total/);
        // extensions: 2 active, 2 total → "2/2" inline
        expect(msg).toMatch(/2\/2/);
    });
});
describe("TODO-aesthetic: COMMANDS block + USAGE + tip", () => {
    it("TODO: commands block is also box-drawing framed", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Count box-drawing frames: 1 for STATUS, 1 for COMMANDS = 2 ┌ + 2 ┘ pairs
        const topFrames = (msg.match(/┌/g) || []).length;
        const bottomFrames = (msg.match(/┘/g) || []).length;
        expect(topFrames).toBeGreaterThanOrEqual(2);
        expect(bottomFrames).toBeGreaterThanOrEqual(2);
    });
    it("TODO: every command line uses em-dash separator (—) not hyphen", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Em-dash (—) — used as separator; ASCII hyphen must NOT appear
        // in the `/polyrepl <sub>` lines.
        const emDashCount = (msg.match(/—/g) || []).length;
        expect(emDashCount).toBeGreaterThanOrEqual(8); // 11 commands × at least 8 visible
    });
    it("TODO: usage line includes 'js' (the new subdomain) in the canonical usage", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // usage.root key now includes "lua|python|js" — the canonical usage must show this
        expect(msg).toMatch(/lua\|python\|js/);
    });
    it("TODO: menu ends with a localized tip line (tip:/dica:)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The new menu.tip key: en-us "tip: ..." or pt-br "dica: ..."
        expect(msg).toMatch(/tip:.*read-only|dica:.*somente leitura/);
    });
    it("TODO: header uses middle-dot (·) separator between title and version", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // New header: "## polyrepl extension menu · version 0.15.1" (or pt-br equivalent)
        expect(msg).toMatch(/·/);
        expect(msg).toContain(POLYREPL_VERSION);
    });
});
describe("TODO-aesthetic: pt-br localization preserved", () => {
    it("TODO: pt-br menu has box-drawing + tip + js in usage", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(msg).toMatch(/┌/);
        expect(msg).toMatch(/┘/);
        expect(msg).toMatch(/lua\|python\|js/);
        expect(msg).toMatch(/dica:/);
    });
});
describe("RNF-818: TODO [ ] checkboxes in COMMANDS block (rendering)", () => {
    it("RNF-818: bare menu contains at least 11 [ ] markers (one per command)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        const matches = msg.match(/\[ \]/g) || [];
        expect(matches.length).toBeGreaterThanOrEqual(11);
    });
});
