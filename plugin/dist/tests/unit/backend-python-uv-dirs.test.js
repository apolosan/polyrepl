// tests/unit/backend-python-uv-dirs.test.ts
// RF-PY-UVDIRS-01..03: uv's cache and managed-python directories are fixed when the Python
// backend loads, so a later HOME change (test isolation, sandboxed hosts) cannot cold-start uv.
// A cold uv re-downloads the interpreter and re-resolves every pinned requirement on EACH
// probe, which pushed kernel start past 180 s (tests/integration/mcp-native-python.test.ts).
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
const saved = { ...process.env };
afterEach(() => {
    process.env = { ...saved };
});
describe("RF-PY-UVDIRS: uv directories survive a HOME change", () => {
    it("RF-PY-UVDIRS-01: after the backend loads, uv resolves the ORIGINAL cache and python dirs even with HOME moved", async () => {
        // Compare with what uv resolved BEFORE the move. Asserting the default ~ path would go red for
        // anyone who already exports UV_CACHE_DIR / XDG_CACHE_HOME — the setup RF-PY-UVDIRS-02 honours.
        const beforeCache = spawnSync("uv", ["cache", "dir"], { encoding: "utf8" });
        const beforePython = spawnSync("uv", ["python", "dir"], { encoding: "utf8" });
        expect(beforeCache.status, "uv is required for the Python backend: " + beforeCache.stderr).toBe(0);
        await import("../../src/repl/backend-python.js");
        process.env.HOME = "/tmp/polyrepl-uvdirs-fake-home";
        const cache = spawnSync("uv", ["cache", "dir"], { encoding: "utf8", env: process.env });
        const py = spawnSync("uv", ["python", "dir"], { encoding: "utf8", env: process.env });
        expect(cache.stdout.trim(), cache.stderr).toBe(beforeCache.stdout.trim());
        expect(py.stdout.trim(), py.stderr).toBe(beforePython.stdout.trim());
    });
    it("RF-PY-UVDIRS-02: an explicit UV_CACHE_DIR / UV_PYTHON_INSTALL_DIR from the user is never overridden", async () => {
        const { pinUvDirs } = await import("../../src/repl/backend-python.js");
        const env = { UV_CACHE_DIR: "/custom/cache", UV_PYTHON_INSTALL_DIR: "/custom/py", HOME: "/h" };
        pinUvDirs(env);
        expect(env.UV_CACHE_DIR).toBe("/custom/cache");
        expect(env.UV_PYTHON_INSTALL_DIR).toBe("/custom/py");
    });
    it("RF-PY-UVDIRS-03: with nothing set, the dirs follow uv's XDG defaults for the CURRENT home", async () => {
        const { pinUvDirs } = await import("../../src/repl/backend-python.js");
        const env = { HOME: "/h" };
        pinUvDirs(env);
        expect(env.UV_CACHE_DIR).toBe("/h/.cache/uv");
        expect(env.UV_PYTHON_INSTALL_DIR).toBe("/h/.local/share/uv/python");
        const xdg = { HOME: "/h", XDG_CACHE_HOME: "/x/cache", XDG_DATA_HOME: "/x/data" };
        pinUvDirs(xdg);
        expect(xdg.UV_CACHE_DIR).toBe("/x/cache/uv");
        expect(xdg.UV_PYTHON_INSTALL_DIR).toBe("/x/data/uv/python");
    });
});
