/**
 * tests/unit/codebase-sanitization.test.ts
 *
 * RF-SAN-01..07 — post-removal sanitization battery (2026-10-20).
 *
 * Pins the hygiene contracts the sanitization pass establishes:
 *   - no dead module survives (luajit probe/integration had zero production importers),
 *   - no bytecode or build residue ships in `dist/` or pollutes `src/`,
 *   - the asset copy cannot reintroduce that residue,
 *   - no i18n key outlives the feature that read it,
 *   - no relative import points at a file that does not exist.
 *
 * Source: explicit in-turn user instruction, 2026-10-20 ("realize uma SANITIZAÇÃO COMPLETA do
 * codebase: correção de referências, remoção de dead code, refatoração, otimização").
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";
const ROOT = path.resolve(".");
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");
function walk(dir, match, out = []) {
    if (!fs.existsSync(dir))
        return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory())
            walk(full, match, out);
        else if (entry.isFile() && match(full, entry.name))
            out.push(full);
    }
    return out;
}
const tsFiles = (dir) => walk(dir, (_f, n) => n.endsWith(".ts"));
// ---------------------------------------------------------------------------
describe("RF-SAN-01 — dead modules are gone", () => {
    const dead = ["src/repl/luajit-integration.ts", "src/repl/luajit-probe.ts"];
    for (const rel of dead) {
        it(`${rel} does not exist`, () => {
            expect(fs.existsSync(path.join(ROOT, rel))).toBe(false);
        });
    }
    it("no source file imports the removed modules", () => {
        const offenders = [];
        for (const file of tsFiles(SRC)) {
            const text = fs.readFileSync(file, "utf8");
            if (/luajit-integration|luajit-probe/.test(text))
                offenders.push(path.relative(ROOT, file));
        }
        expect(offenders).toEqual([]);
    });
    it("their test file is gone too", () => {
        expect(fs.existsSync(path.join(ROOT, "tests/unit/repl/luajit-probe.test.ts"))).toBe(false);
    });
    it("dist carries no compiled copy", () => {
        for (const rel of ["repl/luajit-integration.js", "repl/luajit-probe.js", "repl/luajit-integration.d.ts", "repl/luajit-probe.d.ts"]) {
            expect(fs.existsSync(path.join(DIST, rel)), rel).toBe(false);
        }
    });
});
// ---------------------------------------------------------------------------
describe("RF-SAN-02 — no bytecode residue in the tree that ships", () => {
    // NOTE: running the Python battery legitimately creates src/**/__pycache__. What must never
    // happen is (a) that residue being versioned and (b) it leaking into the published dist/.
    it(".gitignore keeps __pycache__ and *.pyc out of version control", () => {
        const text = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
        expect(text).toMatch(/__pycache__/);
        expect(text).toMatch(/\*\.pyc/);
    });
    // The live tree is contaminated by tests that spawn Python against dist/ AFTER this file
    // runs, so a live scan is order-dependent and meaningless. The durable contract is the
    // FILTER: the only writer of dist/python must drop bytecode. Exercised on the real regex.
    it("the copy filter drops __pycache__ and *.pyc and keeps real sources", () => {
        const src = fs.readFileSync(path.join(ROOT, "scripts", "copy-assets.mjs"), "utf8");
        const m = /const SKIP = \/(.+)\/;/.exec(src);
        expect(m).not.toBeNull();
        const skip = new RegExp(m[1]);
        expect(skip.test("src/python/__pycache__/status.cpython-311.pyc")).toBe(true);
        expect(skip.test("src/python/helpers/fs.pyc")).toBe(true);
        expect(skip.test("src/python/helpers/fs.py")).toBe(false);
        expect(skip.test("src/python/helpers/__init__.py")).toBe(false);
    });
});
// ---------------------------------------------------------------------------
describe("RF-SAN-03 — the asset copy cannot reintroduce bytecode", () => {
    it("scripts/copy-assets.mjs filters __pycache__/.pyc", () => {
        const text = fs.readFileSync(path.join(ROOT, "scripts", "copy-assets.mjs"), "utf8");
        expect(text).toMatch(/__pycache__/);
        expect(text).toMatch(/\.pyc/);
        expect(text).toMatch(/filter/);
    });
});
// ---------------------------------------------------------------------------
describe("RF-SAN-04 — no i18n key outlives its consumer", () => {
    const catalogKeys = (locale) => fs
        .readFileSync(path.join(SRC, "i18n", "catalogs", `${locale}.ts`), "utf8")
        .split("\n")
        .map((l) => l.match(/^\s*"([A-Za-z0-9_.]+)"\s*:/))
        .filter((m) => m !== null)
        .map((m) => m[1]);
    for (const locale of ["en-us", "pt-br"]) {
        it(`${locale} drops the synthetic subagent-runner keys`, () => {
            const orphan = catalogKeys(locale).filter((k) => /^runner\.(kind|mode|summary)\./.test(k));
            expect(orphan).toEqual([]);
        });
    }
    it("the two catalogs stay in parity", () => {
        const en = new Set(catalogKeys("en-us"));
        const pt = new Set(catalogKeys("pt-br"));
        expect([...en].filter((k) => !pt.has(k))).toEqual([]);
        expect([...pt].filter((k) => !en.has(k))).toEqual([]);
    });
});
// ---------------------------------------------------------------------------
describe("RF-SAN-05 — documentation no longer advertises the removed feature", () => {
    it("docs/POLYREPL_FEATURE_LIST.md marks [SUBTASKS] as removed", () => {
        const text = fs.readFileSync(path.join(ROOT, "docs", "POLYREPL_FEATURE_LIST.md"), "utf8");
        const lines = text.split("\n");
        const envelopeRow = lines.find((l) => l.startsWith("[SUBTASKS]"));
        const section = lines.find((l) => /^##\s+15\.\s+Subtasks/i.test(l));
        expect(envelopeRow, "envelope feature-list row").toBeDefined();
        expect(envelopeRow).toMatch(/REMOVED/);
        expect(section, "section 15 heading").toBeDefined();
        expect(section).toMatch(/REMOVED/);
    });
});
// ---------------------------------------------------------------------------
describe("RF-SAN-06 — no dangling relative import (src + tests)", () => {
    // Anchor to real module edges: static `import/export ... from "x"` and `await import("x")`.
    // A quoted example inside a test (e.g. a source-text assertion) must not count.
    const specRe = /^\s*(?:import|export)\b[^\n]*?from\s*["'](\.[^"']+)["']|^\s*(?:const\s+\{[^}]*\}\s*=\s*)?await\s+import\(\s*["'](\.[^"']+)["']\s*\)/gm;
    /** Imports inside a template literal or a comment are data, not module edges. */
    function liveSource(text) {
        return text
            .replace(/`[\s\S]*?`/g, '""')
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/(^|\s)\/\/[^\n]*/g, "$1");
    }
    function resolves(fromFile, spec) {
        const base = path.resolve(path.dirname(fromFile), spec);
        const candidates = [base];
        const ext = path.extname(base);
        if (ext === ".js")
            candidates.push(base.slice(0, -3) + ".ts");
        if (ext === ".js")
            candidates.push(base.slice(0, -3) + ".tsx");
        if (!ext)
            candidates.push(base + ".ts", base + ".tsx", base + ".json", path.join(base, "index.ts"));
        return candidates.some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    }
    it("every relative import resolves to an existing file", () => {
        const dangling = [];
        for (const dir of [SRC, path.join(ROOT, "tests")]) {
            for (const file of tsFiles(dir)) {
                const text = liveSource(fs.readFileSync(file, "utf8"));
                for (const m of text.matchAll(specRe)) {
                    const spec = (m[1] ?? m[2]);
                    if (spec.includes("${"))
                        continue; // template-built, not statically checkable
                    if (!resolves(file, spec))
                        dangling.push(`${path.relative(ROOT, file)} -> ${spec}`);
                }
            }
        }
        expect(dangling).toEqual([]);
    });
});
