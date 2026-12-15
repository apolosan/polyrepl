// RF-790..RF-793 + RF-335: /polyrepl js on|off|activate|deactivate routes through
// the dispatcher and emits the [JSREPL] tag. Backward-compatible with RF-335
// (lua/python) tests and the existing polyrepl-menu contract.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";
function makeFakePi(opts) {
    const active = opts?.active ?? ["read", "bash", "polyrepl"];
    const all = active.map((name) => ({
        name,
        sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" },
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-js-dispatch-"));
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
describe("RF-790: /polyrepl js dispatch — JSREPL routing", () => {
    it("RF-790: 'js on' routes through dispatcher (not usage.unknown) and emits [JSREPL]", async () => {
        const pi = makeFakePi();
        await run(pi, "js on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("JSREPL selected");
        expect(msg).not.toMatch(/usage\.unknown|unknown command|invalid command/i);
    });
    it("RF-790: 'js activate' is recognized (alias for 'js on')", async () => {
        const pi = makeFakePi();
        await run(pi, "js activate");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("JSREPL selected");
    });
    it("RF-791: 'js off' routes through dispatcher (auto-exclusive complement)", async () => {
        const pi = makeFakePi();
        await run(pi, "js off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        // Backward compat: js off always activates python per current COMPLEMENT_REPL
        expect(msg).toBe("PYREPL selected");
    });
    it("RF-791: 'js deactivate' is recognized (alias for 'js off')", async () => {
        const pi = makeFakePi();
        await run(pi, "js deactivate");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
    });
    it("RF-790: 'js on' notifies at INFO level (success), not WARNING", async () => {
        const pi = makeFakePi();
        await run(pi, "js on");
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
    it("RF-790: 'js off' notifies at INFO level (success), not WARNING", async () => {
        const pi = makeFakePi();
        await run(pi, "js off");
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
});
describe("RF-790: usage errors for unknown subcommands still warn", () => {
    it("'js bogus' emits a WARNING (usage error)", async () => {
        const pi = makeFakePi();
        await run(pi, "js bogus");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
    it("'js' alone (no action) emits a WARNING (usage error)", async () => {
        const pi = makeFakePi();
        await run(pi, "js");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
    it("'rust on' falls through to usage.unknown (WARNING) — unknown language never activates", async () => {
        const pi = makeFakePi();
        await run(pi, "rust on");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
});
describe("RF-793: regression — lua/python dispatch unchanged after JS addition", () => {
    it("RF-793: 'lua on' still produces [LUAREPL] tag (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
        expect(msg).not.toContain("JSREPL");
    });
    it("RF-793: 'python on' still produces [PYREPL] tag (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, "python on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
        expect(msg).not.toContain("JSREPL");
    });
    it("RF-793: 'python off' still lands on [LUAREPL] tag (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, "python off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
    });
    it("RF-793: 'lua off' still lands on [PYREPL] tag (regression guard)", async () => {
        const pi = makeFakePi();
        await run(pi, "lua off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
    });
});
describe("RNF-815: dispatcher idempotency for js", () => {
    it("RNF-815: 'js on' twice — both calls INFO, no churn in active set", async () => {
        const pi = makeFakePi();
        const before = [...pi.getActiveTools()];
        await run(pi, "js on");
        pi.notify.mockClear();
        await run(pi, "js on");
        const after = pi.getActiveTools();
        expect(after.sort()).toEqual(before.sort());
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
});
// =============================================================================
// Gap closure: javascript alias + TODO [ ] checkbox marker
// RF-794 (alias), RNF-818 (TODO checkbox), AGENTS.md update (doc)
// =============================================================================
describe("RF-794: /polyrepl javascript alias routes to JS backend", () => {
    it("RF-794: 'javascript on' is recognized as alias for 'js on'", async () => {
        const pi = makeFakePi();
        await run(pi, "javascript on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        // The aliased path must produce the [JSREPL] tag (same as 'js on')
        expect(msg).toBe("JSREPL selected");
        expect(msg).not.toMatch(/usage\.unknown|unknown command|invalid command/i);
    });
    it("RF-794: 'javascript off' is recognized as alias for 'js off'", async () => {
        const pi = makeFakePi();
        await run(pi, "javascript off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        // complement(js) = python per current COMPLEMENT_REPL → tag = [PYREPL]
        expect(msg).toBe("PYREPL selected");
    });
    it("RF-794: 'javascript activate' is recognized (alias for activate)", async () => {
        const pi = makeFakePi();
        await run(pi, "javascript activate");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("JSREPL selected");
    });
    it("RF-794: 'javascript deactivate' is recognized (alias for deactivate)", async () => {
        const pi = makeFakePi();
        await run(pi, "javascript deactivate");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
    });
    it("RF-794: 'javascript' alone (no action) emits a WARNING (usage error)", async () => {
        const pi = makeFakePi();
        await run(pi, "javascript");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
});
describe("RNF-818: COMMANDS block uses [ ] TODO checkboxes", () => {
    it("RNF-818: every command line begins with a [ ] marker (uniform TODO style)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Extract lines starting with /polyrepl in the COMMANDS section
        const commandsMatch = msg.match(/###\s+Commands[\s\S]*?(?=usage:|$)/);
        expect(commandsMatch, "no COMMANDS section found").not.toBeNull();
        const commandsBlock = commandsMatch[0];
        // Every /polyrepl line must be prefixed with [ ]
        const commandLines = commandsBlock.match(/^\s*\[\s*\]\s*\/polyrepl/gm) || [];
        // All 11 command lines must have [ ] marker
        expect(commandLines.length).toBeGreaterThanOrEqual(11);
    });
    it("RNF-818: [ ] marker appears at least 11 times in the menu (full subdomain coverage)", async () => {
        const pi = makeFakePi();
        await run(pi, undefined);
        const msg = pi.notify.mock.calls[0]?.[0] ?? "";
        // Count "[ ]" occurrences — must be at least 11 (one per command)
        const matches = msg.match(/\[ \]/g) || [];
        expect(matches.length).toBeGreaterThanOrEqual(11);
    });
});
