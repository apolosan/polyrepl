// RF-WASM-01 (Phase 4) — the extension's STATIC module graph must not pull the
// pi host runtime (`@earendil-works/pi-coding-agent`) into the extension load.
//
// MEASURED on the reference host (pi 1.5.0, `PI_TIMING=1`):
//
//   extension with NO imports ............  63 ms
//   extension importing `typebox` ........ 211 ms
//   extension importing `pi-tui` .........  92 ms
//   extension importing `pi-coding-agent` 1001 ms   <-- the whole cost
//
// pi's loader (jiti) resolves `@earendil-works/pi-coding-agent` into its OWN
// module registry, which drags jiti + Babel + pi's barrel in a second time —
// ~940 ms that the extension pays on EVERY session start.
//
// The extension therefore NEVER imports the host runtime statically: the
// pieces it needs (`getMarkdownTheme`) are resolved through a lazy accessor
// (`src/tools/pi-host.ts`) that is warmed in the background at session start.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
const SRC = resolve(import.meta.dirname, "..", "..", "src");
/** Resolve a relative import specifier to a source file. */
function resolveRelative(from, specifier) {
    if (!specifier.startsWith("."))
        return null;
    const base = resolve(dirname(from), specifier).replace(/\.js$/, ".ts");
    if (existsSync(base))
        return base;
    if (existsSync(`${base}.ts`))
        return `${base}.ts`;
    return null;
}
/** Strip comments so a MENTION of an import in prose is not counted as one. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}
/** The transitive closure of RELATIVE imports, starting at `entry`. */
function staticClosure(entry) {
    const seen = new Set();
    const walk = (file) => {
        if (seen.has(file) || !existsSync(file))
            return;
        seen.add(file);
        const src = stripComments(readFileSync(file, "utf8"));
        for (const m of src.matchAll(/from\s+"([^"]+)"/g)) {
            const target = resolveRelative(file, m[1]);
            if (target)
                walk(target);
        }
    };
    walk(entry);
    return [...seen];
}
/** Runtime (non-type) imports of a package inside a file. */
function runtimeImportsOf(file, pkg) {
    const src = stripComments(readFileSync(file, "utf8"));
    const found = [];
    const re = /import\s+(?!type\s)(\{[^}]*\}|\*\s+as\s+\w+|\w+)\s+from\s+"([^"]+)"/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        if (m[2] === pkg)
            found.push(m[1].replace(/\s+/g, " ").trim());
    }
    return found;
}
describe("extension static graph excludes the pi host runtime (RF-WASM-01)", () => {
    it("RF-WASM-01: the entry's static graph has NO runtime import of @earendil-works/pi-coding-agent", () => {
        const closure = staticClosure(resolve(SRC, "index.ts"));
        const offenders = [];
        for (const file of closure) {
            const imports = runtimeImportsOf(file, "@earendil-works/pi-coding-agent");
            if (imports.length > 0)
                offenders.push(`${file.replace(SRC + "/", "")} -> ${imports.join(", ")}`);
        }
        expect(offenders).toEqual([]);
    });
    it("RF-WASM-01: the tool facade's static graph has NO runtime import of @earendil-works/pi-coding-agent", () => {
        const closure = staticClosure(resolve(SRC, "tools/polyrepl.ts"));
        const offenders = [];
        for (const file of closure) {
            const imports = runtimeImportsOf(file, "@earendil-works/pi-coding-agent");
            if (imports.length > 0)
                offenders.push(`${file.replace(SRC + "/", "")} -> ${imports.join(", ")}`);
        }
        expect(offenders).toEqual([]);
    });
    it("RF-WASM-01: the entry's static graph stays small — the loader pays per module", () => {
        const closure = staticClosure(resolve(SRC, "index.ts"));
        // Baseline before the reset: 193 modules (every backend tool was imported
        // statically, dragging the whole REPL world in). After the lazy hub, the
        // lazy MCP runtime and the lazy pi-host runtime: 78. The guard keeps the
        // graph from growing back.
        expect(closure.length).toBeLessThanOrEqual(80);
    });
});
