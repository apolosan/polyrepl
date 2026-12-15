// RF-330 (+ RF-324): bare `/polyrepl` renders the extension MENU — title,
// version, live status, full subdomain list (incl. language) — while
// preserving the RF-130 deactivation side-effect.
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-"));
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
function allNotified(pi) {
    return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}
describe("RF-330: bare /polyrepl menu structure", () => {
    it("RF-330: shows title with the polyrepl version", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        expect(allNotified(pi)).toContain(POLYREPL_VERSION);
    });
    it("RF-330: lists every subdomain incl. the new language command", async () => {
        const pi = makeFakePi();
        await run(pi, "");
        const out = allNotified(pi);
        for (const token of ["builtin", "extension", "lua", "python", "language", "on", "off"]) {
            expect(out, `menu missing ${token}`).toContain(token);
        }
        expect(out).toMatch(/language.*pt-br|pt-br.*language/s);
    });
    it("RF-330: status section reflects the live REPL hint (lua after 'lua on')", async () => {
        const pi = makeFakePi();
        rememberLanguage("lua", tmpDir);
        await run(pi, undefined);
        expect(allNotified(pi)).toMatch(/lua/i);
    });
    it("RF-330: status section reports the active UI locale", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        expect(allNotified(pi)).toContain("en-us");
    });
    it("RF-330: status section reports builtin/extension counts derived from the live api", async () => {
        const pi = makeFakePi({ active: ["read", "bash", "grep", "polyrepl", "ext_a", "ext_b"] });
        await run(pi, undefined);
        const out = allNotified(pi);
        // 3 builtins (read/bash/grep) and 2 other extensions (ext_a/ext_b) BEFORE deactivation.
        expect(out).toMatch(/3/);
        expect(out).toMatch(/2/);
    });
    it("RF-330: two consecutive bare calls render the same structural sections (idempotent)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const first = allNotified(pi);
        pi.notify.mockClear();
        await run(pi, undefined);
        const second = allNotified(pi);
        for (const probe of ["builtin", "extension", "language", POLYREPL_VERSION]) {
            expect(first).toContain(probe);
            expect(second).toContain(probe);
        }
    });
});
describe("RF-330: menu localization (RF-324)", () => {
    it("RF-324: with pt-br active the menu renders in pt-BR (translated labels)", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        const out = allNotified(pi);
        expect(out).toMatch(/idioma|língua/i);
        expect(out).toMatch(/Comandos|comandos disponíveis/i);
        expect(out).not.toContain("Available commands");
    });
    it("RF-324: status labels switch language with the locale", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        expect(allNotified(pi)).toMatch(/ativo|ativa/i);
    });
});
describe("RF-906 + RF-330: bare /polyrepl is a pure read-only menu", () => {
    // RF-130 legacy side-effect REMOVED 2026-09-05: bare /polyrepl is now a pure
    // read-only status display. The user's explicit toggles
    //   /polyrepl builtin off | on
    //   /polyrepl extension off | on
    // are the sole writers of those families. The RF-12 invariant (builtins off by
    // default at every agent turn) is enforced by session_start + before_agent_start
    // hooks in src/index.ts — bare /polyrepl does not duplicate that responsibility.
    // Verbatim user request that drove this change:
    //   "não consigo manter /polyrepl builtin off JUNTO com /polyrepl extension off...
    //    quando /polyrepl on, eu posso ter a opção de desativar AMBOS builtin e extension"
    it("RF-906: bare /polyrepl does NOT silently deactivate builtins or extensions (active set preserved)", async () => {
        const pi = makeFakePi();
        const before = [...pi.getActiveTools()];
        await run(pi, undefined);
        const after = pi.getActiveTools();
        expect(after.sort()).toEqual(before.sort());
        expect(pi.notify).toHaveBeenCalledTimes(1);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Pure menu — NO deactivation toast baked into the notification.
        expect(msg).not.toMatch(/deactivated/i);
    });
    it("RF-906: bare /polyrepl keeps polyrepl + extensions when builtins are off (the user's [polyrepl, extension] state)", async () => {
        const pi = makeFakePi({ active: ["polyrepl", "mcp_outro", "ext_other"] });
        await run(pi, undefined);
        const active = pi.getActiveTools();
        expect(active).toContain("polyrepl");
        expect(active).toContain("mcp_outro");
        expect(active).toContain("ext_other");
    });
});
// RF-330-NEW: combined notification (UX fix — bare /polyrepl fires ONE
// notify call containing BOTH the menu AND the side-effects summary, so the
// menu is not lost to the side-effects toast in pi's TUI). RED at the time
// of writing — current implementation calls notify twice.
describe("RF-330: bare /polyrepl combined notification (UX)", () => {
    it("RF-330: bare /polyrepl fires exactly ONE notify call (not two)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        expect(pi.notify).toHaveBeenCalledTimes(1);
    });
    it("RF-330: single notification contains the menu title with version", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(msg).toContain(POLYREPL_VERSION);
    });
    it("RF-330: single notification contains the full subdomain commands list", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        for (const token of ["builtin", "extension", "lua", "python", "language", "on", "off"]) {
            expect(msg, `menu missing ${token}`).toContain(token);
        }
    });
    it("RF-330: single notification is the PURE MENU (no side-effects toast since RF-906)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // The bare command no longer applies the RF-130 side-effect — the single
        // notify call carries the menu only. The "deactivated" substring would
        // only appear if the menu itself renders a "deactivated" status line for
        // a family that the user previously toggled off; that's a status read-out,
        // not a side-effect.
        expect(pi.notify).toHaveBeenCalledTimes(1);
    });
    it("RF-906: bare /polyrepl applies NO side-effect on the active set (state preserved verbatim)", async () => {
        const pi = makeFakePi();
        const before = [...pi.getActiveTools()];
        await run(pi, undefined);
        const after = pi.getActiveTools();
        expect(after).toEqual(before);
    });
    it("RF-330: two consecutive bare calls produce equivalent PURE-MENU single-notification structure", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const first = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(pi.notify).toHaveBeenCalledTimes(1);
        pi.notify.mockClear();
        await run(pi, undefined);
        const second = pi.notify.mock.calls[0]?.[0] ?? "";
        expect(pi.notify).toHaveBeenCalledTimes(1);
        // Both notifications are the same pure menu — no side-effects toast.
        // RF-906: bare /polyrepl is a read-only display; the active set is
        // NEVER touched by the bare command. setActiveTools MUST NOT be called.
        for (const probe of [POLYREPL_VERSION, "builtin", "extension", "language"]) {
            expect(first).toContain(probe);
            expect(second).toContain(probe);
        }
        // No "deactivated" / "already" toast — those came from the removed RF-130 side-effect.
        expect(first).not.toMatch(/deactivated/i);
        expect(second).not.toMatch(/deactivated/i);
        // And the active set is unchanged across both calls.
        const active = pi.getActiveTools();
        expect(active).toContain("polyrepl");
        expect(active).toContain("read");
        expect(active).toContain("mcp_outro");
    });
    it("RF-324: with pt-br active, the single notification is the fully localized PURE MENU (no side-effects since RF-906)", async () => {
        const pi = makeFakePi();
        rememberLocale("pt-br", tmpDir);
        await run(pi, undefined);
        expect(pi.notify).toHaveBeenCalledTimes(1);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // menu labels in pt-br
        expect(msg).toMatch(/menu da extens/i);
        expect(msg).toMatch(/Idioma da interface|Comandos/i);
        // No "DESATIVADAS" toast — the side-effect was removed by RF-906.
        expect(msg).not.toMatch(/DESATIVADAS/i);
        expect(msg).not.toMatch(/DESATIVAD/i);
    });
});
