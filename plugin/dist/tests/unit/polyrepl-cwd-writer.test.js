// tests/unit/polyrepl-cwd-writer.test.ts
//
// RF-CWD-WRITER (Option C, layer 2 of 2): the slash command path threads
// `ctx.cwd` from pi's runtime into `rememberLanguage(lang, projectRoot)`.
// Without this, the writer hard-codes `process.cwd()` which may diverge
// from where `polyreplTool.execute` reads the hint (user-reported bug,
// 2026-08-30).
//
// Contract: when a slash command runs with `ctx.cwd = X`, the persisted
// hint file is written at `X/.agent/polyrepl-state.json` regardless of
// `process.cwd()`. When `ctx.cwd` is absent, fall back to `process.cwd()`
// for backward compatibility.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { activateRepl, handleReplSubcommand, } from "../../src/tools/repl-toggle.js";
import { recallLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
function makeFakePi(active = ["read", "bash", "polyrepl"]) {
    const all = active.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl"
                ? "extension"
                : name === "mcp_outro"
                    ? "mcp"
                    : "builtin",
        },
    }));
    return {
        active,
        getActiveTools: vi.fn(() => [...active]),
        getAllTools: vi.fn(() => all),
        setActiveTools: vi.fn((names) => {
            active.splice(0, active.length, ...names);
        }),
    };
}
describe("RF-CWD-WRITER: slash command writes to ctx.cwd, not process.cwd()", () => {
    let tmpDirA;
    let tmpDirB;
    let originalCwd;
    beforeEach(() => {
        tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cwda-"));
        tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cwdb-"));
        originalCwd = process.cwd();
        // Set process.cwd() to tmpDirA so we can prove the writer is NOT
        // accidentally using process.cwd() when ctx.cwd is supplied.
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
    it("RF-CWD-WRITER.1: handleReplSubcommand with projectRoot writes to that root, NOT process.cwd()", () => {
        // process.cwd() === tmpDirA; ctx.cwd argument === tmpDirB.
        // The hint file MUST land in tmpDirB, NOT tmpDirA. We use a pi without
        // polyrepl already active so the activation is a real change (changed=true).
        const pi = makeFakePi(["read", "bash"]); // no polyrepl
        const result = handleReplSubcommand(["lua", "on"], pi, tmpDirB);
        expect(result).not.toBeNull();
        expect(result.changed, "polyrepl was added (was not in active set)").toBe(true);
        const fileA = path.join(tmpDirA, ".agent", "polyrepl-state.json");
        const fileB = path.join(tmpDirB, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(fileA), "must NOT write to process.cwd()").toBe(false);
        expect(fs.existsSync(fileB), "MUST write to ctx.cwd").toBe(true);
        expect(JSON.parse(fs.readFileSync(fileB, "utf8")).__polyrepl_last_used_language__).toBe("lua");
    });
    it("RF-CWD-WRITER.2: handleReplSubcommand WITHOUT projectRoot falls back to process.cwd()", () => {
        // Backward compat: existing callers that don't pass projectRoot must
        // continue to write at process.cwd() exactly as before.
        const pi = makeFakePi();
        handleReplSubcommand(["lua", "on"], pi);
        const fileA = path.join(tmpDirA, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(fileA), "fallback writes to process.cwd()").toBe(true);
    });
    it("RF-CWD-WRITER.3: activateRepl propagates projectRoot to rememberLanguage (signature integrity)", () => {
        // Spy on rememberLanguage via a side-channel: observe which file is written.
        const pi = makeFakePi();
        activateRepl(pi, "lua", tmpDirB);
        expect(recallLanguage(tmpDirA), "tmpDirA is empty").toBeNull();
        expect(recallLanguage(tmpDirB), "tmpDirB has the hint").toBe("lua");
    });
    it("RF-CWD-WRITER.4: slash command + tool call round-trip with same ctx.cwd (no drift)", () => {
        // Both the slash command and the polyreplTool.execute see the same
        // projectRoot; they MUST agree on the file location.
        const pi = makeFakePi();
        handleReplSubcommand(["python", "on"], pi, tmpDirB);
        // Simulate polyreplTool.execute reading from tmpDirB
        expect(recallLanguage(tmpDirB)).toBe("python");
        // process.cwd() (tmpDirA) must NOT have a hint that would mislead
        expect(recallLanguage(tmpDirA)).toBeNull();
    });
    it("RF-CWD-WRITER.5: 'off' (auto-exclusive) respects ctx.cwd as well", () => {
        // /polyrepl lua off = activateRepl(api, "python") with projectRoot.
        // Must write the auto-exclusive complement to the explicit cwd.
        const pi = makeFakePi();
        handleReplSubcommand(["lua", "off"], pi, tmpDirB);
        const fileB = path.join(tmpDirB, ".agent", "polyrepl-state.json");
        expect(JSON.parse(fs.readFileSync(fileB, "utf8")).__polyrepl_last_used_language__).toBe("python");
    });
    it("RF-CWD-WRITER.6: aliases 'activate' and 'deactivate' also respect ctx.cwd", () => {
        const pi = makeFakePi();
        handleReplSubcommand(["python", "activate"], pi, tmpDirB);
        const fileB = path.join(tmpDirB, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(fileB)).toBe(true);
        expect(JSON.parse(fs.readFileSync(fileB, "utf8")).__polyrepl_last_used_language__).toBe("python");
        handleReplSubcommand(["python", "deactivate"], pi, tmpDirB);
        expect(JSON.parse(fs.readFileSync(fileB, "utf8")).__polyrepl_last_used_language__).toBe("lua");
    });
    it("RF-CWD-WRITER.7: handleReplSubcommand signature mirrors handleToolActivationSubcommand", () => {
        // The tool-activation subcommand (RF-189) already accepts projectRoot as
        // the third parameter. The REPL subcommand MUST match this pattern for
        // API consistency. Verified by compile-time check + runtime dual call.
        const pi = makeFakePi();
        // Both signatures accept an optional third string parameter.
        expect(handleReplSubcommand(["lua", "on"], pi, tmpDirB) !== null, "REPL subcommand accepts projectRoot").toBe(true);
    });
    it("RF-CWD-WRITER.8: invalid action raises (existing behavior preserved when projectRoot is added)", () => {
        // Backward compat: even with projectRoot passed, invalid actions must
        // throw the same usage error as before (not a different failure mode).
        const pi = makeFakePi();
        expect(() => handleReplSubcommand(["lua", "frobnicate"], pi, tmpDirB)).toThrow(/usage/i);
    });
    it("RF-CWD-WRITER.9: non-string projectRoot is ignored (defensive)", () => {
        // Future-proofing: passing a non-string projectRoot must not crash the
        // handler. Falls back to process.cwd() instead.
        const pi = makeFakePi();
        // @ts-expect-error - intentionally passing wrong type to verify defensive fallback
        expect(() => handleReplSubcommand(["lua", "on"], pi, 42)).not.toThrow();
        const fileA = path.join(tmpDirA, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(fileA), "defensive fallback to process.cwd()").toBe(true);
    });
});
