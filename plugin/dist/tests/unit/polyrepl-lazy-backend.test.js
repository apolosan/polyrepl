// RF-WASM-01 — Phase 1: the extension entry must NOT eagerly evaluate backend modules.
//
// The polyrepl module graph is hub-and-spoke: `src/tools/polyrepl.ts` statically
// imported all six backend tools, so importing the extension entry pulled the
// ENTIRE graph (session, envelope, learning, CLM, MCP, RLM) — 1,265 ms measured
// on the reference host. This battery pins the lazy-loading contract that makes
// the WASM reset pay off.
//
// Contract:
//   * a successful backend load is memoized (one module evaluation);
//   * concurrent first calls share ONE in-flight promise;
//   * a FAILED load is NOT cached — a later call retries;
//   * the rejection carries the original error;
//   * `polyreplTool.execute` resolves the backend through the loader and
//     delegates to it with the routed language.
//
// Restriction 15: this battery adds coverage; it does not weaken any existing
// test. The pre-existing source-contract suites (js-routing, polyrepl-esm-compat,
// tool-timeout-parametrizable, learning-session-id) must keep passing unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BACKEND_MODULE_BY_LANGUAGE, loadBackendTool, resetBackendLoaderForTests, setBackendLoaderOverride, setBackendLoadersForTests, } from "../../src/tools/backend-loader.js";
const ROOT = resolve(import.meta.dirname, "..", "..");
const POLYREPL_SRC = resolve(ROOT, "src", "tools", "polyrepl.ts");
const LOADER_SRC = resolve(ROOT, "src", "tools", "backend-loader.ts");
const ALL_LANGUAGES = ["lua", "python", "js", "julia", "lisp", "shell"];
function fakeTool(name) {
    return {
        name,
        execute: vi.fn(async () => ({
            content: [{ type: "text", text: `from ${name}` }],
            details: { backend: name },
        })),
    };
}
describe("lazy backend loader (RF-WASM-01)", () => {
    beforeEach(() => {
        resetBackendLoaderForTests();
    });
    afterEach(() => {
        resetBackendLoaderForTests();
    });
    it("RF-WASM-01: a successful load is memoized — the backend module is evaluated once for N calls", async () => {
        const loader = vi.fn(async () => fakeTool("lua"));
        setBackendLoadersForTests({ lua: loader });
        const first = await loadBackendTool("lua");
        const second = await loadBackendTool("lua");
        expect(loader).toHaveBeenCalledTimes(1);
        expect(second).toBe(first);
    });
    it("RF-WASM-01: concurrent first calls share ONE in-flight promise — a parallel turn does not evaluate the module twice", async () => {
        let resolveLoader;
        const loader = vi.fn(() => new Promise((res) => {
            resolveLoader = res;
        }));
        setBackendLoadersForTests({ lua: loader });
        const p1 = loadBackendTool("lua");
        const p2 = loadBackendTool("lua");
        expect(loader).toHaveBeenCalledTimes(1);
        resolveLoader(fakeTool("lua"));
        const [a, b] = await Promise.all([p1, p2]);
        expect(a).toBe(b);
    });
    it("RF-WASM-01: a FAILED load is not cached — a later call retries the load", async () => {
        const loader = vi.fn(async () => {
            throw new Error("backend module missing");
        });
        setBackendLoadersForTests({ lua: loader });
        await expect(loadBackendTool("lua")).rejects.toThrow("backend module missing");
        await expect(loadBackendTool("lua")).rejects.toThrow("backend module missing");
        expect(loader).toHaveBeenCalledTimes(2);
    });
    it("RF-WASM-01: a failed load rejects with the ORIGINAL error — the cause is never swallowed", async () => {
        const cause = new Error("EACCES: cannot open backend");
        setBackendLoadersForTests({ lua: async () => { throw cause; } });
        await expect(loadBackendTool("lua")).rejects.toBe(cause);
    });
    it("RF-WASM-01: a successful load after a failure is cached — the retry result is memoized", async () => {
        let attempts = 0;
        setBackendLoadersForTests({
            lua: async () => {
                attempts += 1;
                if (attempts === 1)
                    throw new Error("transient");
                return fakeTool("lua");
            },
        });
        await expect(loadBackendTool("lua")).rejects.toThrow("transient");
        const ok = await loadBackendTool("lua");
        const again = await loadBackendTool("lua");
        expect(attempts).toBe(2);
        expect(again).toBe(ok);
    });
    it("RF-WASM-01: every supported language maps to its own backend module and export", () => {
        expect(Object.keys(BACKEND_MODULE_BY_LANGUAGE).sort()).toEqual([...ALL_LANGUAGES].sort());
        expect(BACKEND_MODULE_BY_LANGUAGE.lua).toEqual({ module: "./luarepl.js", exportName: "luareplTool" });
        expect(BACKEND_MODULE_BY_LANGUAGE.python).toEqual({ module: "./pyrepl.js", exportName: "pyreplTool" });
        expect(BACKEND_MODULE_BY_LANGUAGE.js).toEqual({ module: "./jsrepl.js", exportName: "jsreplTool" });
        expect(BACKEND_MODULE_BY_LANGUAGE.julia).toEqual({ module: "./juliaRepl.js", exportName: "juliaReplTool" });
        expect(BACKEND_MODULE_BY_LANGUAGE.lisp).toEqual({ module: "./sbclRepl.js", exportName: "sbclReplTool" });
        expect(BACKEND_MODULE_BY_LANGUAGE.shell).toEqual({ module: "./shellrepl.js", exportName: "shellreplTool" });
    });
    it("RF-WASM-01: the loader module imports every backend DYNAMICALLY — no static backend import remains", () => {
        const src = readFileSync(LOADER_SRC, "utf8");
        for (const lang of ALL_LANGUAGES) {
            const { module } = BACKEND_MODULE_BY_LANGUAGE[lang];
            // A dynamic import is `import("...")`; a static one is `import ... from "..."`.
            expect(src).toContain(`import("${module}")`);
        }
        expect(src).not.toMatch(/^import\s+[^;]*from\s+"\.\/(lua|python|js|julia|sbcl|shell)repl?\.js"/m);
    });
    it("RF-WASM-01: the extension entry has NO static backend import — importing it must not evaluate a backend", () => {
        const src = readFileSync(POLYREPL_SRC, "utf8");
        for (const lang of ALL_LANGUAGES) {
            const { module } = BACKEND_MODULE_BY_LANGUAGE[lang];
            expect(src).not.toMatch(new RegExp(`^import\\s+[^;]*from\\s+"${module.replace(/[/.]/g, (c) => `\\${c}`)}"`, "m"));
        }
    });
});
describe("polyrepl delegates through the lazy loader (RF-WASM-01)", () => {
    let projectRoot;
    beforeEach(() => {
        resetBackendLoaderForTests();
        projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-lazy-"));
    });
    afterEach(() => {
        resetBackendLoaderForTests();
        fs.rmSync(projectRoot, { recursive: true, force: true });
    });
    it("RF-WASM-01: execute() resolves the backend by the persisted hint and delegates to it — the tool still works", async () => {
        const { polyreplTool, rememberLanguage } = await import("../../src/tools/polyrepl.js");
        const tool = fakeTool("python");
        const seen = [];
        setBackendLoaderOverride(async (language) => {
            seen.push(language);
            return tool;
        });
        rememberLanguage("python", projectRoot);
        const result = await polyreplTool.execute("call-1", { code: "print('x')" }, undefined, undefined, { cwd: projectRoot });
        expect(seen).toEqual(["python"]);
        expect(tool.execute).toHaveBeenCalledTimes(1);
        expect(result.content[0]?.text).toBe("from python");
        expect(result.details.polyreplLanguage).toBe("python");
    });
    it("RF-WASM-01: a backend that fails to load surfaces the error — the turn does not silently no-op", async () => {
        const { polyreplTool, rememberLanguage } = await import("../../src/tools/polyrepl.js");
        setBackendLoaderOverride(async () => {
            throw new Error("backend unavailable");
        });
        rememberLanguage("lua", projectRoot);
        await expect(polyreplTool.execute("call-2", { code: "print(1)" }, undefined, undefined, { cwd: projectRoot })).rejects.toThrow("backend unavailable");
    });
    it("RF-WASM-01: the language routed to the loader is the PERSISTED hint — routing stays state-based", async () => {
        const { polyreplTool, rememberLanguage } = await import("../../src/tools/polyrepl.js");
        const seen = [];
        setBackendLoaderOverride(async (language) => {
            seen.push(language);
            return fakeTool(language);
        });
        rememberLanguage("shell", projectRoot);
        await polyreplTool.execute("call-3", { code: "echo hi" }, undefined, undefined, { cwd: projectRoot });
        expect(seen).toEqual(["shell"]);
    });
});
