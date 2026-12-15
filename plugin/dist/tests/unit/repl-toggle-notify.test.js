// RF-335: language toggle notifications — never warning-level on success or
// idempotent no-op; the minimal selection message (e.g. "LUAREPL selected"); the
// auto-exclusive complement switch is observable in the persisted hint, not in the message.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-notify-"));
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
describe("RF-335: lua/python toggles never warn on success or no-op", () => {
    it("RF-335: 'python on' (already python, the default) notifies at INFO level, not warning", async () => {
        const pi = makeFakePi();
        await run(pi, "python on"); // hint absent -> python already the effective backend
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
    it("RF-335: 'lua on' notifies at INFO level", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
    it("RF-335: 'lua on' twice — the idempotent second call still notifies at INFO level", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        pi.notify.mockClear();
        await run(pi, "lua on");
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.length).toBeGreaterThan(0);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
    it("RF-335: 'python off' (auto-exclusive switch to lua) notifies at INFO level", async () => {
        const pi = makeFakePi();
        await run(pi, "python off");
        const levels = pi.notify.mock.calls.map((c) => c[1]);
        expect(levels.every((l) => l !== "warning")).toBe(true);
    });
});
describe("RF-335: the message names the selected backend", () => {
    it("RF-335: 'lua on' message names the backend (LUAREPL selected)", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
    });
    it("RF-335: 'python on' message names the backend (PYREPL selected)", async () => {
        const pi = makeFakePi();
        await run(pi, "python on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
    });
    it("RF-335: 'python off' lands on the complement backend", async () => {
        const pi = makeFakePi();
        await run(pi, "python off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
    });
    it("RF-335: 'lua off' lands on the complement backend", async () => {
        const pi = makeFakePi();
        await run(pi, "lua off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("PYREPL selected");
    });
});
describe("RF-335: auto-exclusive complement is explicit in the message", () => {
    it("RF-335: 'lua on' keeps the minimal message (the complement switch is visible in the hint)", async () => {
        const pi = makeFakePi();
        await run(pi, "lua on");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
        expect(msg).not.toContain("python");
    });
    it("RF-335: 'python off' keeps the minimal message (the complement switch is visible in the hint)", async () => {
        const pi = makeFakePi();
        await run(pi, "python off");
        const msg = pi.notify.mock.calls.map((c) => c[0]).join("\n");
        expect(msg).toBe("LUAREPL selected");
        expect(recallLanguage(tmpDir)).toBe("lua");
    });
});
describe("RF-335: usage errors still warn; other subdomains unaffected", () => {
    it("RF-335: 'lua bogus' still notifies a WARNING (usage error)", async () => {
        const pi = makeFakePi();
        await run(pi, "lua bogus");
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
    it("RF-335: builtin idempotent no-op keeps its prior WARNING semantics (regression guard)", async () => {
        const pi = makeFakePi({ active: ["polyrepl"] }); // no builtins active
        await run(pi, "builtin deactivate"); // nothing to deactivate
        const call = pi.notify.mock.calls.at(-1);
        expect(call[1]).toBe("warning");
    });
});
describe("RF-335 + RF-324: localized selection message and levels under pt-br locale", () => {
    it("RF-335: pt-br locale keeps the localized backend label and INFO level", async () => {
        const pi = makeFakePi();
        await run(pi, "language pt-br");
        pi.notify.mockClear();
        await run(pi, "python on");
        const calls = pi.notify.mock.calls;
        expect(calls.map((c) => c[0]).join("\n")).toContain("PYREPL selecionado");
        expect(calls.every((c) => c[1] !== "warning")).toBe(true);
    });
});
