/**
 * RF-660..RF-664 — S16: the SHARED SPAWN RESOLVER.
 *
 * The tool resolved `{projectRoot, extensionRoot, runtimeDir}` inside its own handler. Session hooks
 * receive no ctx, so any hook that wants to spawn work (bundle sync, deferred consolidation) must
 * resolve the SAME context through a shared module — otherwise the spawn fails silently in a detached
 * process (failsafe audit finding F-03 / patch P-05).
 *
 * These tests pin the contract the hooks rely on:
 *   - the extension root is derived from the module location, NEVER from process.cwd();
 *   - the runtime dir prefers dist/python and falls back to src/python, and reports degradation;
 *   - the interpreter honours PYREPL_PYTHON and otherwise stays undefined (caller keeps "python3");
 *   - describeSpawnContext() is the single object both the tool and the hooks consume.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describeSpawnContext, resolveExtensionRoot, resolveProjectRoot, resolvePythonBin, resolveRuntimeDir, SPAWN_DEGRADED_NOTICE, } from "../../src/repl/extension-root.js";
const tempDirs = [];
function tmp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spawn-root-"));
    tempDirs.push(dir);
    return dir;
}
afterEach(() => {
    while (tempDirs.length)
        fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});
describe("shared spawn resolver (RF-660..RF-664)", () => {
    // RF-660: the extension root must be derived from the module's own location. A hook may run with a
    // different working directory than the tool; deriving it from cwd would silently spawn nothing.
    it("RF-660: derives an absolute extension root from the module, independent of process.cwd()", () => {
        const before = resolveExtensionRoot();
        expect(path.isAbsolute(before)).toBe(true);
        expect(fs.statSync(before).isDirectory()).toBe(true);
        expect(fs.existsSync(path.join(before, "package.json"))).toBe(true);
        const previousCwd = process.cwd();
        const elsewhere = tmp();
        try {
            process.chdir(elsewhere);
            expect(resolveExtensionRoot()).toBe(before);
        }
        finally {
            process.chdir(previousCwd);
        }
    });
    // RF-661: dist first (production), src second (dev) — and an honest empty string when neither
    // carries the Python runtime, so callers can degrade instead of spawning a broken command.
    it("RF-661: prefers dist/python, falls back to src/python, and returns empty when neither exists", () => {
        const root = resolveExtensionRoot();
        const resolved = resolveRuntimeDir(root);
        expect(resolved).toMatch(/(dist|src)[/\\]python$/);
        expect(fs.existsSync(path.join(resolved, "learning", "consolidate.py"))).toBe(true);
        const distPreferred = path.join(root, "dist", "python");
        if (fs.existsSync(path.join(distPreferred, "learning", "consolidate.py"))) {
            expect(resolved).toBe(distPreferred);
        }
        const empty = tmp();
        expect(resolveRuntimeDir(empty)).toBe("");
        fs.mkdirSync(path.join(empty, "src", "python", "learning"), { recursive: true });
        expect(resolveRuntimeDir(empty)).toBe("");
        fs.writeFileSync(path.join(empty, "src", "python", "learning", "consolidate.py"), "# stub\n");
        expect(resolveRuntimeDir(empty)).toBe(path.join(empty, "src", "python"));
    });
    // RF-662: the interpreter contract — an explicit override wins, otherwise the caller keeps its
    // historical "python3" default (never invent a path that may not exist).
    it("RF-662: honours PYREPL_PYTHON and leaves the default to the caller", () => {
        expect(resolvePythonBin({ PYREPL_PYTHON: "/opt/venv/bin/python" })).toBe("/opt/venv/bin/python");
        expect(resolvePythonBin({})).toBeUndefined();
        expect(resolvePythonBin({ PYREPL_PYTHON: "   " })).toBeUndefined();
    });
    // RF-663: one object, four fields — the single shape the tool and the hooks both consume.
    it("RF-663: describeSpawnContext returns the complete, non-degraded context for this repo", () => {
        const ctx = describeSpawnContext({ cwd: "/tmp/somewhere-else" });
        expect(ctx.projectRoot).toBe("/tmp/somewhere-else");
        expect(ctx.extensionRoot).toBe(resolveExtensionRoot());
        expect(ctx.runtimeDir).toBe(resolveRuntimeDir(resolveExtensionRoot()));
        expect(ctx.pythonBin).toBeUndefined();
        expect(ctx.degraded).toBe(false);
        expect(ctx.notice).toBe("");
    });
    // RF-664: degradation is explicit and ASCII — a missing runtime must produce a notice a hook can
    // print, never a silent no-op (failsafe audit: "silent detached-spawn failure").
    it("RF-664: an unusable runtime dir is reported as degraded with an ASCII notice", () => {
        const empty = tmp();
        const ctx = describeSpawnContext({ cwd: empty, extensionRoot: empty });
        expect(ctx.runtimeDir).toBe("");
        expect(ctx.degraded).toBe(true);
        expect(ctx.notice).toBe(SPAWN_DEGRADED_NOTICE);
        expect(/^[\x20-\x7e]*$/.test(ctx.notice)).toBe(true);
        expect(SPAWN_DEGRADED_NOTICE).toMatch(/runtime/i);
    });
    // RF-663 (boundary): projectRoot follows ctx.cwd when present and the process cwd otherwise.
    it("RF-663: project root follows the caller and never the extension root", () => {
        const cwd = process.cwd();
        expect(resolveProjectRoot()).toBe(cwd);
        expect(resolveProjectRoot("/tmp/ctx-root")).toBe("/tmp/ctx-root");
        expect(resolveProjectRoot(" ")).toBe(cwd);
    });
});
