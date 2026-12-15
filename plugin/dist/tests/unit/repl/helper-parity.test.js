// tests/unit/repl/helper-parity.test.ts
// RF-HELPER-PARITY-COVERAGE: the canonical catalog (src/repl/helper-catalog.ts)
// must resolve in ALL six REPL backends. This battery is the regression guard for
// "not every helper is available in the REPLs": a helper present in one runtime
// but absent in another fails here by name, so the gap can never ship silently.
//
// The checks are STATIC (they read the shipped sources) plus one live Python
// registry probe, so they run even when an interpreter is not installed in the
// test container.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_LANGUAGES, HELPER_CATALOG, catalogedHelperNames, helpersMissingFor, nativeSymbol, } from "../../../src/repl/helper-catalog.js";
const ROOT = resolve(import.meta.dirname, "../../..");
const LUA_DIR = join(ROOT, "src/lua/helpers");
const JS_BUNDLE = join(ROOT, "src/js/helpers/index.js");
const SHELL_DIR = join(ROOT, "src/shell/helpers");
const JULIA_HELPERS = join(ROOT, "src/julia/helpers.jl");
const SBCL_HELPERS = join(ROOT, "src/sbcl/helpers.lisp");
/** `helpers.def("pack", "name"` registrations (Lua / JS share the shape). */
function runtimeRegistrations(source) {
    const out = new Set();
    for (const m of source.matchAll(/helpers\.def\(\s*"([a-z_]+)"\s*,\s*"([a-z_0-9]+)"/g)) {
        out.add(`${m[1]}.${m[2]}`);
    }
    return out;
}
function luaRegistered() {
    const out = new Set();
    for (const file of readdirSync(LUA_DIR).filter((f) => f.endsWith(".lua"))) {
        for (const name of runtimeRegistrations(readFileSync(join(LUA_DIR, file), "utf8")))
            out.add(name);
    }
    return out;
}
function jsRegistered() {
    return runtimeRegistrations(readFileSync(JS_BUNDLE, "utf8"));
}
function pythonRegistered() {
    const script = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(join(ROOT, "src/python/helpers"))})`,
        `sys.path.insert(0, ${JSON.stringify(join(ROOT, "src/python"))})`,
        "import framework",
        "print('\\n'.join(framework.list_helpers()))",
    ].join("\n");
    const stdout = execFileSync("python3", ["-c", script], {
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    });
    return new Set(stdout.split("\n").map((l) => l.trim()).filter(Boolean));
}
/** Julia documents the canonical surface in `_CATALOG` inside helpers.jl. */
function juliaRegistered() {
    const source = readFileSync(JULIA_HELPERS, "utf8");
    const out = new Set();
    for (const m of source.matchAll(/\("([a-z_]+\.[a-z_0-9]+)",\s*"/g)) {
        if (m[1])
            out.add(m[1]);
    }
    return out;
}
function sbclRegistered() {
    const source = readFileSync(SBCL_HELPERS, "utf8");
    const out = new Set();
    for (const entry of HELPER_CATALOG) {
        const symbol = entry.impl?.sbcl;
        if (!symbol)
            continue;
        if (source.includes(`(defun ${symbol} `))
            out.add(`${entry.pack}.${entry.name}`);
    }
    return out;
}
function shellRegistered() {
    const source = readdirSync(SHELL_DIR)
        .filter((f) => f.endsWith(".sh"))
        .map((f) => readFileSync(join(SHELL_DIR, f), "utf8"))
        .join("\n");
    const out = new Set();
    for (const entry of HELPER_CATALOG) {
        const symbol = entry.impl?.shell;
        if (!symbol)
            continue;
        if (new RegExp(`^${symbol}\\s*\\(\\)\\s*\\{`, "m").test(source)) {
            out.add(`${entry.pack}.${entry.name}`);
        }
    }
    return out;
}
const REGISTRY_PROBES = {
    lua: luaRegistered,
    python: pythonRegistered,
    js: jsRegistered,
    julia: juliaRegistered,
    sbcl: sbclRegistered,
    shell: shellRegistered,
};
describe("RF-HELPER-PARITY-COVERAGE: canonical helpers exist in every REPL", () => {
    it("the catalog declares an implementation for all six backends", () => {
        for (const entry of HELPER_CATALOG) {
            for (const language of CATALOG_LANGUAGES) {
                expect(entry.impl?.[language], `${entry.pack}.${entry.name} missing impl for ${language}`).toBeTruthy();
            }
        }
    });
    it.each(CATALOG_LANGUAGES)("every catalogued helper resolves in %s", (language) => {
        const present = REGISTRY_PROBES[language]();
        const missing = helpersMissingFor(language, (canonical) => {
            const entry = HELPER_CATALOG.find((h) => `${h.pack}.${h.name}` === canonical);
            if (!entry)
                return false;
            if (language === "julia" || language === "sbcl" || language === "shell")
                return present.has(canonical);
            return present.has(nativeSymbol(entry.pack, entry.name, language) ?? canonical);
        });
        expect(missing, `${language} is missing: ${missing.join(", ")}`).toEqual([]);
    });
    it("catalogedHelperNames covers the 13 canonical helpers", () => {
        expect(catalogedHelperNames()).toEqual([
            "fs.read_file", "fs.write_file", "fs.ls",
            "json.encode", "json.decode", "json.pretty",
            "path.join", "path.basename", "path.dirname",
            "sh.run", "sh.has",
            "crypto.sha256", "crypto.random_uuid",
        ]);
    });
    it("helpersMissingFor reports the exact absent helpers", () => {
        const missing = helpersMissingFor("lua", (canonical) => canonical !== "crypto.random_uuid");
        expect(missing).toEqual(["crypto.random_uuid"]);
    });
});
