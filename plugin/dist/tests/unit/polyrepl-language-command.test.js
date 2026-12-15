// RF-322/RF-323/RF-324/RF-327: /polyrepl language subdomain — list, switch,
// invalid id, orthogonality with active-tools.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallLanguage } from "../../src/tools/polyrepl.js";
import { recallLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
function makeFakePi(opts) {
    const active = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro"];
    const all = active.map((name) => ({
        name,
        sourceInfo: { source: name === "polyrepl" ? "extension" : name.startsWith("mcp") ? "mcp" : "builtin" },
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-lang-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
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
describe("/polyrepl language — list (RF-322)", () => {
    it("RF-322: bare 'language' lists all available locales with ids and native labels", async () => {
        const pi = makeFakePi();
        await run(pi, "language");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toContain("en-us");
        expect(msg).toContain("pt-br");
        expect(msg).toMatch(/English/);
        expect(msg).toMatch(/Portugu/);
    });
    it("RF-322: the active locale is marked in the listing", async () => {
        const pi = makeFakePi();
        await run(pi, "language");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        // default locale is en-us; the listing marks it (e.g. '*', '(active)', '(ativa)')
        expect(msg).toMatch(/\*|activ/i);
    });
    it("RF-322: listing performs NO state write (no .agent dir created)", async () => {
        const pi = makeFakePi();
        await run(pi, "language");
        expect(fs.existsSync(path.join(tmpDir, ".agent", "polyrepl-state.json"))).toBe(false);
    });
    it("RF-322: listing does not touch the active tools", async () => {
        const pi = makeFakePi();
        await run(pi, "language");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
    });
});
describe("/polyrepl language — switch (RF-323)", () => {
    it("RF-323: 'language pt-br' switches the locale and confirms in pt-BR", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        expect(recallLocale()).toBe("pt-br");
        const msg = pi.notify.mock.calls.at(-1)[0];
        // Confirmation is rendered in the NEW locale (pt-BR): Portuguese words expected.
        expect(msg).toMatch(/idioma|língua|portugu/i);
        expect(msg).not.toMatch(/language (set|switched|changed)/i);
    });
    it("RF-323: 'language en-us' switches back to en-us with an English confirmation", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        await run(pi, "language en-us");
        expect(recallLocale()).toBe("en-us");
        const msg = pi.notify.mock.calls.at(-1)[0];
        expect(msg).toMatch(/language|English/i);
    });
    it("RF-323: ids are case-insensitive ('language PT-BR' works)", async () => {
        const pi = makeFakePi();
        await run(pi, "language PT-BR");
        expect(recallLocale()).toBe("pt-br");
    });
    it("RF-323: setting the already-active locale is an idempotent info no-op", async () => {
        const pi = makeFakePi();
        await run(pi, "language en-us"); // en-us is the default
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1] ?? "info").toBe("info"); // NOT a warning
        expect(call[0]).toMatch(/already/i);
    });
    it("RF-323: switching locale never changes the active tools (orthogonal surface)", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
    });
    it("RF-328: switching locale preserves the REPL language hint", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        expect(recallLanguage()).toBe("lua");
        await run(pi, "language pt-br");
        expect(recallLanguage()).toBe("lua");
        expect(recallLocale()).toBe("pt-br");
    });
});
describe("/polyrepl language — invalid id (RF-327)", () => {
    it("RF-327: 'language fr-fr' warns (localized) listing the valid ids; no state written", async () => {
        const pi = makeFakePi();
        await run(pi, "language fr-fr");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
        expect(call[0]).toMatch(/en-us/);
        expect(call[0]).toMatch(/pt-br/);
        expect(fs.existsSync(path.join(tmpDir, ".agent", "polyrepl-state.json"))).toBe(false);
        expect(recallLocale()).toBe("en-us");
    });
    it("RF-327: invalid id does not touch the active tools", async () => {
        const pi = makeFakePi();
        await run(pi, "language klingon");
        expect(pi.setActiveTools).not.toHaveBeenCalled();
    });
    it("RF-327: the invalid-id warning is localized when pt-br is active", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        await run(pi, "language xx-yy");
        const msg = pi.notify.mock.calls.at(-1)[0];
        expect(msg).toMatch(/inválid|desconhecid|suportad/i);
    });
});
describe("RF-324: other subdomains render in the active locale", () => {
    it("RF-324: after 'language pt-br', a builtin notification is in pt-BR", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        await run(pi, "builtin deactivate");
        const msg = pi.notify.mock.calls.at(-1)[0];
        expect(msg).toMatch(/desativad|embutid|nativ/i);
        expect(msg).not.toMatch(/DEACTIVATED/);
    });
    it("RF-324: unknown subcommand usage line is localized when pt-br is active", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        await run(pi, "bogus");
        const msg = pi.notify.mock.calls.at(-1)[0];
        expect(msg).toMatch(/uso|comando/i);
    });
});
