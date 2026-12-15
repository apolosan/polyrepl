// tests/unit/polyrepl-live-switch.test.ts
//
// Bug reproduction: /polyrepl python off (or any language subcommand) MUST
// change the LIVE routing of the consolidated polyrepl tool immediately,
// without requiring pi to restart.
//
// User observation (translated from Portuguese):
//   "/polyrepl python off doesn't change polyrepl state LIVE in the session,
//    only in .agent/polyrepl-state.json. The agent can still use Python (or
//    Lua) in the session. The switch only takes effect after leaving pi and
//    re-entering."
//
// Expected behavior (RF-99.override): the persisted hint is the SOLE source
// of truth for routing, and execute() re-reads it on every call. So a switch
// via the meta-command MUST be picked up by the very next execute() — no
// restart needed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { polyreplTool, recallLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { activateRepl, handleReplSubcommand, DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
function makeFakePi(opts) {
    const active = opts?.active ?? ["read", "bash", "polyrepl", "mcp_outro"];
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" ? "extension" :
                name === "mcp_outro" ? "mcp" :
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
function run(pi, args) {
    let handler = async () => { };
    const api = {
        registerCommand: (_name, def) => { handler = def.handler; },
        getActiveTools: pi.getActiveTools,
        getAllTools: pi.getAllTools,
        setActiveTools: pi.setActiveTools,
    };
    registerPolyreplCommand(api);
    return handler(args, { ui: { notify: pi.notify } });
}
describe("RF-LIVE-SWITCH: /polyrepl <lang> on|off changes live routing without restart", () => {
    let tmpDir;
    let originalCwd;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-live-"));
        // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
        useReplScriptMode(tmpDir);
        originalCwd = process.cwd();
        process.chdir(tmpDir);
        // RF-CACHE: clear module-level cache so prior tests don't leak.
        resetLiveLanguageForTests();
    });
    afterEach(() => {
        process.chdir(originalCwd);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });
    it("RF-LIVE-SWITCH.1: /polyrepl python off -> next execute() routes to Lua (NOT Python)", async () => {
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        expect(recallLanguage(tmpDir)).toBe("python");
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua-ok" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py-ok" }], details: {} });
        const ctx = { cwd: tmpDir };
        await polyreplTool.execute("c1", { code: "print(1)" }, undefined, undefined, ctx);
        expect(pySpy).toHaveBeenCalledTimes(1);
        expect(luaSpy).not.toHaveBeenCalled();
        pySpy.mockClear();
        luaSpy.mockClear();
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl", "mcp_outro"] });
        await run(pi, "python off");
        expect(recallLanguage(tmpDir)).toBe("lua");
        await polyreplTool.execute("c2", { code: "print(1)" }, undefined, undefined, ctx);
        expect(luaSpy, "after /polyrepl python off, polyrepl must route to Lua").toHaveBeenCalledTimes(1);
        expect(pySpy, "after /polyrepl python off, polyrepl must NOT route to Python").not.toHaveBeenCalled();
    });
    it("RF-LIVE-SWITCH.2: /polyrepl python on (from a different starting hint) -> next execute() routes to Python", async () => {
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "lua" }));
        expect(recallLanguage(tmpDir)).toBe("lua");
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua-ok" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py-ok" }], details: {} });
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl", "mcp_outro"] });
        await run(pi, "python on");
        expect(recallLanguage(tmpDir)).toBe("python");
        const ctx = { cwd: tmpDir };
        await polyreplTool.execute("c3", { code: "print(1)" }, undefined, undefined, ctx);
        expect(pySpy, "after /polyrepl python on, polyrepl must route to Python").toHaveBeenCalledTimes(1);
        expect(luaSpy, "after /polyrepl python on, polyrepl must NOT route to Lua").not.toHaveBeenCalled();
    });
    it("RF-LIVE-SWITCH.3: switching back and forth changes live routing each time (no caching)", async () => {
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        const { luareplTool } = await import("../../src/tools/luarepl.js");
        const { pyreplTool } = await import("../../src/tools/pyrepl.js");
        const luaSpy = vi.spyOn(luareplTool, "execute");
        const pySpy = vi.spyOn(pyreplTool, "execute");
        luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua-ok" }], details: {} });
        pySpy.mockResolvedValue({ content: [{ type: "text", text: "py-ok" }], details: {} });
        const ctx = { cwd: tmpDir };
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl", "mcp_outro"] });
        await polyreplTool.execute("a", { code: "x" }, undefined, undefined, ctx);
        expect(pySpy).toHaveBeenCalledTimes(1);
        expect(luaSpy).toHaveBeenCalledTimes(0);
        pySpy.mockClear();
        luaSpy.mockClear();
        await run(pi, "python off");
        expect(recallLanguage(tmpDir)).toBe("lua");
        await polyreplTool.execute("b", { code: "x" }, undefined, undefined, ctx);
        expect(luaSpy).toHaveBeenCalledTimes(1);
        expect(pySpy).toHaveBeenCalledTimes(0);
        pySpy.mockClear();
        luaSpy.mockClear();
        await run(pi, "lua off");
        expect(recallLanguage(tmpDir)).toBe("python");
        await polyreplTool.execute("c", { code: "x" }, undefined, undefined, ctx);
        expect(pySpy).toHaveBeenCalledTimes(1);
        expect(luaSpy).toHaveBeenCalledTimes(0);
        pySpy.mockClear();
        luaSpy.mockClear();
        await run(pi, "python off");
        expect(recallLanguage(tmpDir)).toBe("lua");
        await polyreplTool.execute("d", { code: "x" }, undefined, undefined, ctx);
        expect(luaSpy).toHaveBeenCalledTimes(1);
        expect(pySpy).toHaveBeenCalledTimes(0);
    });
    it("RF-LIVE-SWITCH.4: every meta-command re-applies setActiveTools (cache-flush signal) so pi invalidates internal state", async () => {
        // Even when polyrepl is already active, /polyrepl <lang> on|off MUST
        // re-call setActiveTools (with the same active-tools list) so any internal
        // cache pi uses to render the active toolset to the model is invalidated.
        // Without this, the user reported the live session kept using the old
        // language until pi was restarted.
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        const pi = makeFakePi({ active: ["read", "bash", "polyrepl", "mcp_outro"] });
        // Baseline: no setActiveTools calls yet.
        expect(pi.setActiveTools.mock.calls.length).toBe(0);
        // Run the toggle.
        await run(pi, "python off");
        // The cache-flush signal MUST fire — exactly one re-application with the SAME list.
        expect(pi.setActiveTools.mock.calls.length, "meta-command must call setActiveTools even when no tools added/removed").toBe(1);
        const reApplied = pi.setActiveTools.mock.calls.at(-1)[0];
        expect(reApplied, "active set must be unchanged (cache-flush only, never kicks other tools out)").toEqual([
            "read", "bash", "polyrepl", "mcp_outro",
        ]);
        // Subsequent calls continue to re-apply (idempotent cache-flush).
        pi.setActiveTools.mockClear();
        await run(pi, "python on");
        expect(pi.setActiveTools.mock.calls.length, "subsequent toggle must also cache-flush").toBe(1);
    });
    // ============================================================================
    // RF-LIVE-SWITCH-v2: extension of the original RF-LIVE-SWITCH tests.
    // After the Option C fix (cwd propagation + in-memory cache), the slash
    // command MUST update live routing even when the slash command's `ctx.cwd`
    // differs from `process.cwd()` (the user-reported bug), AND when the disk
    // write fails or the file is deleted mid-session (defense-in-depth).
    // ============================================================================
    describe("RF-LIVE-SWITCH-v2: live routing survives ctx.cwd divergence + disk failure", () => {
        let tmpDirA;
        let tmpDirB;
        let originalCwd;
        beforeEach(() => {
            tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-lsv2-A-"));
            tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-lsv2-B-"));
            // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
            useReplScriptMode(tmpDirA);
            useReplScriptMode(tmpDirB);
            originalCwd = process.cwd();
            process.chdir(tmpDirA);
            resetLiveLanguageForTests();
        });
        afterEach(() => {
            process.chdir(originalCwd);
            fs.rmSync(tmpDirA, { recursive: true, force: true });
            fs.rmSync(tmpDirB, { recursive: true, force: true });
            resetLiveLanguageForTests();
            vi.restoreAllMocks();
        });
        it("RF-LIVE-SWITCH-v2.1: slash cmd writes to ctx.cwd=A; tool reads from ctx.cwd=A; routes correctly", async () => {
            // Reproduces the user-reported scenario: process.cwd() = tmpDirA, the
            // slash command's ctx.cwd = tmpDirA (the same), the tool call's ctx.cwd
            // = tmpDirA. After `/polyrepl python off`, the next polyrepl call must
            // route to Lua — without any restart.
            const { polyreplTool } = await import("../../src/tools/polyrepl.js");
            const { luareplTool } = await import("../../src/tools/luarepl.js");
            const { pyreplTool } = await import("../../src/tools/pyrepl.js");
            const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "lua-ok" }],
                details: {},
            });
            const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "py-ok" }],
                details: {},
            });
            // Simulate the dispatcher's full path: handleReplSubcommand gets called
            // with the cwd from the slash command's pi context (tmpDirA here).
            const pi = makeFakePi({ active: ["read", "bash", "polyrepl"] });
            activateRepl(pi, "lua", tmpDirA);
            // The next polyrepl call sees the same cwd.
            const ctx = { cwd: tmpDirA };
            await polyreplTool.execute("v2.1", { code: "x" }, undefined, undefined, ctx);
            expect(luaSpy, "after /polyrepl python off, routes to Lua").toHaveBeenCalledTimes(1);
            expect(pySpy, "Python NOT called").not.toHaveBeenCalled();
        });
        it("RF-LIVE-SWITCH-v2.2: slash cmd in ctx.cwd=A, tool call in same ctx.cwd → cache + cwd both win", async () => {
            // Within the same cwd, the cache layer reinforces the cwd thread.
            // The user's reported bug is fixed primarily by the cwd thread (v2.1);
            // this test verifies the cache adds no behavior drift in the happy path.
            const { polyreplTool } = await import("../../src/tools/polyrepl.js");
            const { luareplTool } = await import("../../src/tools/luarepl.js");
            const { pyreplTool } = await import("../../src/tools/pyrepl.js");
            const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "lua" }],
                details: {},
            });
            const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "py" }],
                details: {},
            });
            const pi = makeFakePi();
            activateRepl(pi, "lua", tmpDirA);
            // Tool call in SAME cwd. File + cache both say "lua" → routes to Lua.
            const ctx = { cwd: tmpDirA };
            await polyreplTool.execute("v2.2", { code: "x" }, undefined, undefined, ctx);
            expect(luaSpy, "in same cwd, routes to Lua (cache + file agree)").toHaveBeenCalledTimes(1);
            expect(pySpy, "Python NOT called in same cwd").not.toHaveBeenCalled();
        });
        it("RF-LIVE-SWITCH-v2.2b (cross-cwd boundary): slash cmd in A, tool call in B → falls back to DEFAULT_REPL", async () => {
            // Documents the per-cwd cache boundary. The cache does NOT bridge across
            // cwds — this is intentional and matches the file layer semantics. The
            // user's reported bug is fixed by the cwd thread (v2.1) so this scenario
            // never occurs in production, but the test pins the boundary so it does
            // not silently regress to process-global caching.
            const { polyreplTool } = await import("../../src/tools/polyrepl.js");
            const { luareplTool } = await import("../../src/tools/luarepl.js");
            const { pyreplTool } = await import("../../src/tools/pyrepl.js");
            const { shellreplTool } = await import("../../src/tools/shellrepl.js");
            const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "lua" }],
                details: {},
            });
            const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "py" }],
                details: {},
            });
            const shellSpy = vi.spyOn(shellreplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "shell" }],
                details: {},
            });
            const pi = makeFakePi();
            activateRepl(pi, "lua", tmpDirA);
            // Tool call in DIFFERENT cwd. No cache entry for tmpDirB, no file at
            // tmpDirB → recallLanguage returns null → DEFAULT_REPL wins.
            const ctx = { cwd: tmpDirB };
            await polyreplTool.execute("v2.2b", { code: "x" }, undefined, undefined, ctx);
            if (DEFAULT_REPL === "shell")
                expect(shellSpy, "cross-cwd falls back to DEFAULT_REPL (shell on Linux)").toHaveBeenCalledTimes(1);
            else
                expect(shellSpy).not.toHaveBeenCalled();
            if (DEFAULT_REPL === "python")
                expect(pySpy, "cross-cwd falls back to DEFAULT_REPL (python off Linux)").toHaveBeenCalledTimes(1);
            else
                expect(pySpy).not.toHaveBeenCalled();
            if (DEFAULT_REPL === "lua")
                expect(luaSpy, "cross-cwd falls back to DEFAULT_REPL (lua)").toHaveBeenCalledTimes(1);
            else
                expect(luaSpy, "Lua NOT called across cwds (per-cwd cache boundary)").not.toHaveBeenCalled();
        });
        it("RF-LIVE-SWITCH-v2.3: disk write fails on slash cmd → cache still set → routes correctly", async () => {
            // Use an invalid projectRoot (embedded null byte) to force fs.mkdirSync
            // and fs.writeFileSync to throw — vi.spyOn(fs, ...) is incompatible with
            // the non-configurable fs exports in Node ESM. The cache MUST be set
            // before the disk attempt so routing still works.
            const badRoot = "/\u0000bad/v2.3/root";
            const pi = makeFakePi();
            expect(() => activateRepl(pi, "lua", badRoot)).not.toThrow();
            expect(recallLanguage(badRoot), "cache for badRoot set even when disk write throws").toBe("lua");
            const { polyreplTool } = await import("../../src/tools/polyrepl.js");
            const { luareplTool } = await import("../../src/tools/luarepl.js");
            const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "lua" }],
                details: {},
            });
            const ctx = { cwd: badRoot };
            await polyreplTool.execute("v2.3", { code: "x" }, undefined, undefined, ctx);
            expect(luaSpy, "cache-driven routing works despite disk write failure").toHaveBeenCalledTimes(1);
        });
        it("RF-LIVE-SWITCH-v2.4: file deleted between slash cmd and tool call → cache bridges", async () => {
            const pi = makeFakePi();
            activateRepl(pi, "lua", tmpDirA);
            // External deletion of the file between slash cmd and tool call.
            const statePath = path.join(tmpDirA, ".agent", "polyrepl-state.json");
            if (fs.existsSync(statePath))
                fs.unlinkSync(statePath);
            const { polyreplTool } = await import("../../src/tools/polyrepl.js");
            const { luareplTool } = await import("../../src/tools/luarepl.js");
            const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
                content: [{ type: "text", text: "lua" }],
                details: {},
            });
            const ctx = { cwd: tmpDirA };
            await polyreplTool.execute("v2.4", { code: "x" }, undefined, undefined, ctx);
            expect(luaSpy, "cache survives file deletion").toHaveBeenCalledTimes(1);
        });
        it("RF-LIVE-SWITCH-v2.5: switching back-and-forth in same session updates cache each time", () => {
            // The cache reflects the most recent rememberLanguage. Auto-exclusive
            // semantics mean `python off` flips to `python`, `python on` flips back.
            const pi = makeFakePi();
            activateRepl(pi, "python", tmpDirA);
            expect(recallLanguage(tmpDirA)).toBe("python");
            handleReplSubcommand(["python", "off"], pi, tmpDirA);
            expect(recallLanguage(tmpDirA)).toBe("lua");
            handleReplSubcommand(["python", "on"], pi, tmpDirA);
            expect(recallLanguage(tmpDirA)).toBe("python");
        });
    });
});
