// tests/unit/tools-toggle.test.ts
//
// RF-TOOLS-01..13: the aggregate /polyrepl tools subcommand.
//
// RED-first (AGENTS.md Restriction 2): this battery was written BEFORE any
// implementation exists. `/polyrepl tools` does not exist yet — the router
// falls through to the generic usage.unknown notice, so every behavioral
// test below fails until the Facade-style aggregate handler lands.
//
// Pattern: Facade over the two per-family toggles (builtin + extension).
// The aggregate NEVER re-implements family logic: it delegates to the same
// primitives the sibling subcommands use and persists BOTH user preferences
// (RF-12) so the per-turn guard honours the aggregated choice.
//
// Test harness mirrors tests/unit/builtin-toggle.test.ts (the house fake
// pi: every tool carries a sourceInfo so the toggles can classify them).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { buildPolyreplPanelModel } from "../../src/tools/polyrepl-panel.js";
import { recallBuiltinUserPref, recallExtensionUserPref, recallLanguage, rememberLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
function makeFakePi() {
    // Same fake inventory as tests/unit/builtin-toggle.test.ts: five builtins,
    // the consolidated polyrepl tool (extension source, protected), and an MCP
    // tool that the extension toggle classifies as removable.
    const active = ["read", "bash", "edit", "write", "grep", "polyrepl", "polyrepl", "mcp_outro"];
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: (name === "polyrepl" ? "extension" : name === "mcp_outro" ? "mcp" : "builtin"),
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
let tmpDir = "";
let originalCwd = "";
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-tools-toggle-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
});
async function run(pi, args) {
    let handler = async () => { };
    const api = {
        registerCommand: (_name, def) => {
            handler = def.handler;
        },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    await handler(args, { ui: { notify: pi.notify }, cwd: tmpDir });
}
const BUILTINS = ["read", "bash", "edit", "write", "grep"];
function stateJson() {
    const file = path.join(tmpDir, ".agent", "polyrepl-state.json");
    return JSON.parse(fs.readFileSync(file, "utf8"));
}
describe("RF-TOOLS-01: /polyrepl tools on activates BOTH families", () => {
    it("RF-TOOLS-01: the final active set carries builtins AND other-extension/mcp tools, polyrepl preserved without duplicates", async () => {
        const pi = makeFakePi();
        pi.setActiveTools(["polyrepl", "polyrepl"]); // both families start OFF
        await run(pi, "tools on");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of BUILTINS)
            expect(next, `builtin ${b} must be active`).toContain(b);
        expect(next).toContain("mcp_outro");
        expect(next.filter((n) => n === "polyrepl").length).toBeGreaterThanOrEqual(1);
    });
    it("RF-TOOLS-01: BOTH user preferences are persisted as true", async () => {
        const pi = makeFakePi();
        await run(pi, "tools on");
        expect(recallBuiltinUserPref(tmpDir)).toBe(true);
        expect(recallExtensionUserPref(tmpDir)).toBe(true);
    });
});
describe("RF-TOOLS-02: /polyrepl tools off deactivates BOTH families", () => {
    it("RF-TOOLS-02: only the protected polyrepl tools remain active", async () => {
        const pi = makeFakePi();
        await run(pi, "tools off");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        expect([...next].sort()).toEqual(["polyrepl", "polyrepl"]);
    });
    it("RF-TOOLS-02/09: BOTH user preferences are persisted as false on disk", async () => {
        const pi = makeFakePi();
        await run(pi, "tools off");
        expect(recallBuiltinUserPref(tmpDir)).toBe(false);
        expect(recallExtensionUserPref(tmpDir)).toBe(false);
        const json = stateJson();
        expect(json["__polyrepl_builtin_user_pref__"]).toBe(false);
        expect(json["__polyrepl_extension_user_pref__"]).toBe(false);
    });
});
describe("RF-TOOLS-03: activate/deactivate aliases", () => {
    it("RF-TOOLS-03: tools deactivate behaves exactly like tools off", async () => {
        const pi = makeFakePi();
        await run(pi, "tools deactivate");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        expect([...next].sort()).toEqual(["polyrepl", "polyrepl"]);
        expect(recallBuiltinUserPref(tmpDir)).toBe(false);
        expect(recallExtensionUserPref(tmpDir)).toBe(false);
    });
    it("RF-TOOLS-03: tools activate behaves exactly like tools on", async () => {
        const pi = makeFakePi();
        await run(pi, "tools off");
        await run(pi, "tools activate");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of BUILTINS)
            expect(next).toContain(b);
        expect(next).toContain("mcp_outro");
        expect(recallBuiltinUserPref(tmpDir)).toBe(true);
        expect(recallExtensionUserPref(tmpDir)).toBe(true);
    });
});
describe("RF-TOOLS-04: the aggregate works from ANY prior family state", () => {
    it("RF-TOOLS-04: tools on wins from a mixed state (builtins previously off, extension active)", async () => {
        const pi = makeFakePi();
        await run(pi, "builtin off");
        await run(pi, "tools on");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of BUILTINS)
            expect(next).toContain(b);
        expect(next).toContain("mcp_outro");
        expect(recallBuiltinUserPref(tmpDir)).toBe(true);
        expect(recallExtensionUserPref(tmpDir)).toBe(true);
    });
    it("RF-TOOLS-04: tools off wins from a mixed state (extension previously off, builtins active)", async () => {
        const pi = makeFakePi();
        await run(pi, "extension off");
        await run(pi, "tools off");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        expect([...next].sort()).toEqual(["polyrepl", "polyrepl"]);
        expect(recallBuiltinUserPref(tmpDir)).toBe(false);
        expect(recallExtensionUserPref(tmpDir)).toBe(false);
    });
});
describe("RF-TOOLS-05/06: usage errors leave every preference untouched", () => {
    it("RF-TOOLS-05: missing action reports the tools usage and persists nothing", async () => {
        const pi = makeFakePi();
        await run(pi, "tools");
        const msg = String(pi.notify.mock.calls[0]?.[0]);
        expect(msg).toContain("/polyrepl tools");
        expect(recallBuiltinUserPref(tmpDir)).toBe(null);
        expect(recallExtensionUserPref(tmpDir)).toBe(null);
        expect(pi.setActiveTools).not.toHaveBeenCalled();
    });
    it("RF-TOOLS-06: an unknown action reports the tools usage and persists nothing", async () => {
        const pi = makeFakePi();
        await run(pi, "tools restart");
        const msg = String(pi.notify.mock.calls[0]?.[0]);
        expect(msg).toContain("/polyrepl tools");
        expect(recallBuiltinUserPref(tmpDir)).toBe(null);
        expect(recallExtensionUserPref(tmpDir)).toBe(null);
        expect(pi.setActiveTools).not.toHaveBeenCalled();
    });
});
describe("RF-TOOLS-07: the aggregate never touches the polyrepl tool or the language hint", () => {
    it("RF-TOOLS-07: language hint and polyrepl presence survive tools off/on", async () => {
        const pi = makeFakePi();
        rememberLanguage("lua", tmpDir);
        await run(pi, "tools off");
        await run(pi, "tools on");
        expect(recallLanguage(tmpDir)).toBe("lua");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(next.filter((n) => n === "polyrepl").length).toBeGreaterThanOrEqual(1);
    });
});
describe("RF-TOOLS-08: the aggregated notice names both families", () => {
    it("RF-TOOLS-08: the on notice mentions builtin AND extension in the active locale", async () => {
        const pi = makeFakePi();
        await run(pi, "tools on");
        const msg = String(pi.notify.mock.calls.at(-1)?.[0]);
        expect(msg).toMatch(/builtin/i);
        expect(msg).toMatch(/extension/i);
        expect(msg).toMatch(/ON/);
    });
});
describe("RF-TOOLS-10: unknown subdomains keep the generic fallback", () => {
    it("RF-TOOLS-10: a typo'd subdomain is not silently mapped to tools; the active set is untouched", async () => {
        const pi = makeFakePi();
        await run(pi, "toolz off");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
        const msg = String(pi.notify.mock.calls[0]?.[0]);
        expect(msg).not.toContain("/polyrepl tools");
    });
});
describe("RF-TOOLS-11: the aggregate is idempotent", () => {
    it("RF-TOOLS-11: a second tools off is a no-op on the active set", async () => {
        const pi = makeFakePi();
        await run(pi, "tools off");
        await run(pi, "tools off");
        expect(pi.setActiveTools).toHaveBeenCalledTimes(2); // one call per family, none on the repeat
        expect(recallBuiltinUserPref(tmpDir)).toBe(false);
        expect(recallExtensionUserPref(tmpDir)).toBe(false);
    });
});
describe("RF-TOOLS-12: the per-family toggles stay independent after the aggregate", () => {
    it("RF-TOOLS-12: builtin on after tools off restores ONLY the builtin family", async () => {
        const pi = makeFakePi();
        await run(pi, "tools off");
        await run(pi, "builtin on");
        const next = pi.setActiveTools.mock.calls.at(-1)[0];
        for (const b of BUILTINS)
            expect(next).toContain(b);
        expect(next).not.toContain("mcp_outro");
        expect(recallBuiltinUserPref(tmpDir)).toBe(true);
        expect(recallExtensionUserPref(tmpDir)).toBe(false);
    });
});
describe("RF-TOOLS-13: the aggregate is discoverable (menu + panel parity)", () => {
    it("RF-TOOLS-13: the menu lists /polyrepl tools with a meaningful detail", async () => {
        const pi = makeFakePi();
        let captured = "";
        await run(pi, undefined);
        captured = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        const line = captured.split("\n").find((l) => /^\s*\[ \] \/polyrepl tools /.test(l));
        expect(line, "the tools command must be listed in the menu").toBeDefined();
        const detail = line.split("—")[1]?.trim() ?? "";
        expect(detail.length).toBeGreaterThan(10);
        expect(line.length).toBeLessThanOrEqual(170);
    });
    it("RF-TOOLS-13: the panel lists the same tools token the menu does", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const menuTokens = pi.notify.mock.calls
            .map((c) => c[0])
            .join("\n")
            .match(/^\s*\[ \] \/polyrepl ([A-Za-z0-9.-]+)/gm) ?? [];
        const menuSet = new Set(menuTokens.map((m) => /([A-Za-z0-9.-]+)$/.exec(m)[1]));
        const panelSet = new Set(buildPolyreplPanelModel(pi)
            .pages.find((p) => p.id === "commands")
            .rows.filter((r) => r.kind === "command")
            .map((r) => r.token));
        expect([...panelSet].sort()).toEqual([...menuSet].sort());
    });
});
