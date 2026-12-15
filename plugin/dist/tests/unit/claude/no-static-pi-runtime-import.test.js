// RF-CC-TUI-01: every source module must stay importable in a host without pi
// (the Claude Code MCP server). Only type imports of `@earendil-works/*` are erased
// by the compiler; a static VALUE import makes module loading fail when pi is absent.
// The single sanctioned runtime gateway is `src/tools/pi-host.ts` (lazy require +
// dynamic import()).
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
const SRC = path.resolve(__dirname, "../../../src");
const STATIC_IMPORT = /^\s*import\s+(?!type\b)([^;]*?)\s+from\s+["'](@earendil-works\/[^"']+)["']/gm;
function tsFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? tsFiles(p) : p.endsWith(".ts") && !p.endsWith(".d.ts") ? [p] : [];
    });
}
/** Value bindings of a static import clause (inline `type X` specifiers are erased). */
function valueBindings(clause) {
    const named = clause.match(/\{([\s\S]*)\}/)?.[1];
    const head = clause.replace(/\{[\s\S]*\}/, "").replace(/,\s*$/, "").trim();
    const names = named ? named.split(",").map((s) => s.trim()).filter((s) => s && !s.startsWith("type ")) : [];
    return head ? [head, ...names] : names;
}
describe("RF-CC-TUI-01: no static runtime import of pi packages outside the gateway", () => {
    it("every non-gateway module imports @earendil-works/* as types only", () => {
        const offenders = [];
        for (const file of tsFiles(SRC)) {
            if (file.endsWith(path.join("tools", "pi-host.ts")))
                continue;
            const text = fs.readFileSync(file, "utf8");
            for (const m of text.matchAll(STATIC_IMPORT)) {
                const values = valueBindings(m[1] ?? "");
                if (values.length > 0)
                    offenders.push(`${path.relative(SRC, file)} -> ${m[2]} {${values.join(", ")}}`);
            }
        }
        expect(offenders).toEqual([]);
    });
    it("the scanner flags a value import and ignores type-only forms (detector sensitivity)", () => {
        const probe = (src) => [...src.matchAll(STATIC_IMPORT)].flatMap((m) => valueBindings(m[1] ?? ""));
        expect(probe('import { Markdown } from "@earendil-works/pi-tui";')).toEqual(["Markdown"]);
        expect(probe('import { type Component, Text } from "@earendil-works/pi-tui";')).toEqual(["Text"]);
        expect(probe('import type { Theme } from "@earendil-works/pi-coding-agent";')).toEqual([]);
        expect(probe('import { type Component } from "@earendil-works/pi-tui";')).toEqual([]);
        expect(probe('import * as tui from "@earendil-works/pi-tui";')).toEqual(["* as tui"]);
    });
});
