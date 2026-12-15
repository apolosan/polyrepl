// RNF-809: a published tarball must resolve every bare runtime import it ships.
// Regression guard for 1.1.2, where leaving `typebox` only in peerDependencies made
// `pi install npm:polyrepl` load dist/tools/turn-pipeline.js and die with
// "Cannot find package 'typebox'" (the host suppresses automatic peer installation).
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const ROOT = new URL("../../", import.meta.url).pathname;
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
function sourceFiles(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory())
            return sourceFiles(path);
        return entry.name.endsWith(".ts") ? [path] : [];
    });
}
/** Bare specifiers imported as VALUES (type-only imports are erased by tsc). */
function valueImports(code) {
    const stripped = code
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\*)/.test(line))
        .join("\n");
    const patterns = [
        /(?:^|\n)\s*import\s+(?!type\b)[^"'`;]*?from\s*["']([^"']+)["']/g,
        /(?:^|\n)\s*export\s+(?!type\b)[^"'`;]*?from\s*["']([^"']+)["']/g,
        /(?<!typeof )\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    ];
    return patterns.flatMap((pattern) => [...stripped.matchAll(pattern)].map((match) => match[1]));
}
const isBare = (spec) => !spec.startsWith(".") && !spec.startsWith("node:") && !spec.startsWith("bun:");
describe("published runtime imports are installable (RNF-809)", () => {
    it("RNF-809: every bare value import of src/ is a runtime dependency or a host peer", () => {
        const deps = PKG.dependencies ?? {};
        const unresolved = [];
        for (const file of sourceFiles(join(ROOT, "src"))) {
            for (const spec of valueImports(readFileSync(file, "utf8"))) {
                if (!isBare(spec))
                    continue;
                // Host peers are substituted by the loader; everything else must be installed
                // by npm, because peers are NOT installed for managed npm packages.
                if (spec.startsWith("@earendil-works/"))
                    continue;
                if (deps[spec] === undefined)
                    unresolved.push(`${spec} (${file.slice(ROOT.length)})`);
            }
        }
        expect(unresolved).toEqual([]);
    });
    it("RNF-809: typebox and @sinclair/typebox ship as dependencies, never as peers", () => {
        expect(PKG.dependencies?.["typebox"]).toMatch(/^[\^~]?\d/);
        expect(PKG.dependencies?.["@sinclair/typebox"]).toMatch(/^[\^~]?\d/);
        expect(PKG.peerDependencies?.["typebox"]).toBeUndefined();
        expect(PKG.peerDependencies?.["@sinclair/typebox"]).toBeUndefined();
        expect(Object.keys(PKG.peerDependencies ?? {})).toEqual(["@earendil-works/pi-coding-agent"]);
    });
});
