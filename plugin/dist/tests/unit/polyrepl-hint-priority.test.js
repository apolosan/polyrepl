// tests/unit/polyrepl-hint-priority.test.ts
//
// RF-99.override: polyreplTool.execute() routes BOTH backends by state only.
// The persisted language hint set by `/polyrepl <lang> on` (via
// rememberLanguage → .agent/polyrepl-state.json → recallLanguage) is the
// SOLE source of truth, with an explicit `params.language` overriding and
// DEFAULT_REPL ("python") as the no-hint fallback. The historical
// a content-based heuristic that regex-guessed Lua vs Python from syntax
// markers was REMOVED: routing is now strict, and sending Lua syntax to a
// Python-active REPL is the agent's mistake (the Python kernel returns a
// syntax error, by design).
//
// The contract under test: hint > DEFAULT_REPL. The per-call `language`
// override was REMOVED in the RF-184 strict revision (2026-08-31); legacy
// callers passing `language` are silently ignored (see
// tests/unit/polyrepl-strict-hint-authority.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { shellreplTool } from "../../src/tools/shellrepl.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
describe("RF-99.override: persisted hint takes precedence over strong signals", () => {
    let tmpDir;
    let originalCwd;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-hint-"));
        originalCwd = process.cwd();
        process.chdir(tmpDir);
    });
    afterEach(() => {
        process.chdir(originalCwd);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });
    it("RF-99.override.1: when hint=python and the script is plain Lua, polyrepl routes to python", async () => {
        // Seed the persisted hint as python.
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        // Spy on both underlying tools to see which one gets called. The
        // polyrepl tool is expected to call the python backend because the
        // hint says python, even though the script is a plain Lua snippet.
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        // Fake the underlying tool's response so we don't actually launch a kernel.
        luaSpy.mockResolvedValue({
            content: [{ type: "text", text: "lua-output" }],
            details: {},
        });
        pySpy.mockResolvedValue({
            content: [{ type: "text", text: "py-output" }],
            details: {},
        });
        // The polyreplTool needs an ExtensionContext; build a minimal stand-in
        // matching its contract. The cwd drives recallLanguage().
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const ctx = { cwd: tmpDir };
        // A plain Lua script: this used to win via the "local" strong signal.
        const code = 'local x = 1; print(x)';
        await polyreplTool.execute("call-1", { code }, undefined, undefined, ctx);
        // The hint says python, so the python backend must run.
        expect(pySpy, "python backend should have been invoked").toHaveBeenCalledTimes(1);
        expect(luaSpy, "lua backend should NOT have been invoked when hint=python").not.toHaveBeenCalled();
    });
    it("RF-99.override.2: when hint=lua and the script is plain Python, polyrepl routes to lua", async () => {
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "lua" }));
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} });
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const ctx = { cwd: tmpDir };
        // A plain Python script: this used to win via the "import" strong signal.
        const code = "import os; print(os.getcwd())";
        await polyreplTool.execute("call-2", { code }, undefined, undefined, ctx);
        expect(luaSpy, "lua backend should have been invoked when hint=lua").toHaveBeenCalledTimes(1);
        expect(pySpy, "python backend should NOT have been invoked when hint=lua").not.toHaveBeenCalled();
    });
    it("RF-99.override.4: with NO hint, polyrepl defaults to DEFAULT_REPL — no content-based detection", async () => {
        // No .agent/polyrepl-state.json file -> hint is null. RF-140 (amended
        // 2026-10-15): DEFAULT_REPL is SHREPL on Linux, python elsewhere.
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        const shellSpy = vi.spyOn(shellreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} });
        shellSpy.mockResolvedValue({ content: [{ type: "text", text: "shell" }], details: {} });
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const ctx = { cwd: tmpDir };
        // A script with STRONG LUA SIGNALS (local, function) — routing is
        // state-only, so DEFAULT_REPL is the target. The Lua REPL never sees this.
        await polyreplTool.execute("call-4", { code: 'local x = 1; print(x)' }, undefined, undefined, ctx);
        if (DEFAULT_REPL === "shell")
            expect(shellSpy, "no hint -> shell (DEFAULT_REPL on Linux)").toHaveBeenCalledTimes(1);
        else
            expect(shellSpy, "no hint + non-Linux default -> shell must NOT be auto-selected").not.toHaveBeenCalled();
        if (DEFAULT_REPL === "python")
            expect(pySpy, "no hint -> python (DEFAULT_REPL off Linux)").toHaveBeenCalledTimes(1);
        else
            expect(pySpy, "no hint + non-python default -> python must NOT be auto-selected").not.toHaveBeenCalled();
        if (DEFAULT_REPL === "lua")
            expect(luaSpy, "no hint -> lua (DEFAULT_REPL)").toHaveBeenCalledTimes(1);
        else
            expect(luaSpy, "no hint + lua-syntax script must NOT auto-route to lua (no detection)").not.toHaveBeenCalled();
    });
    it("RF-99.override.5: with NO hint and an ambiguous script (print only), polyrepl defaults to DEFAULT_REPL (no detection)", async () => {
        // Pure-prose script with no Python or Lua signal: with no persisted
        // hint, routing is state-only, so DEFAULT_REPL is the target.
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        const shellSpy = vi.spyOn(shellreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} });
        shellSpy.mockResolvedValue({ content: [{ type: "text", text: "shell" }], details: {} });
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const ctx = { cwd: tmpDir };
        await polyreplTool.execute("call-5", { code: 'print("hi")' }, undefined, undefined, ctx);
        if (DEFAULT_REPL === "shell")
            expect(shellSpy, "no hint + ambiguous script -> shell (DEFAULT_REPL on Linux)").toHaveBeenCalledTimes(1);
        else
            expect(shellSpy).not.toHaveBeenCalled();
        if (DEFAULT_REPL === "python")
            expect(pySpy, "no hint + ambiguous script -> python (DEFAULT_REPL off Linux)").toHaveBeenCalledTimes(1);
        else
            expect(pySpy).not.toHaveBeenCalled();
        if (DEFAULT_REPL === "lua")
            expect(luaSpy, "no hint + ambiguous script -> lua (DEFAULT_REPL)").toHaveBeenCalledTimes(1);
        else
            expect(luaSpy).not.toHaveBeenCalled();
    });
});
