// RF-50: "Lua Script ONLY" rule enforcement — static audit tying the policy in
// docs/HELPERS_TO_MODIFY.md to the actual helper sources.
// The policy: helpers MUST be 100% Lua whenever possible; any helper that
// depends on an external binary (or spawns a process) MUST be registered in
// the doc as a candidate for future pure-Lua replacement. Direct process
// spawning through io.popen/os.execute is confined to the single sh transport.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, "../../src/lua/helpers");
const DOC = path.join(here, "../../docs/HELPERS_TO_MODIFY.md");
// Process usage markers: direct spawn from pure-Lua code (Lua stdlib
// io.popen / os.execute) or delegation through the sh transport (sh.run).
// All external-binary use (curl, ps, kill, ls, find, mkdir, test, stat,
// rmdir, nohup, node, jj, git, ...) reaches the system through one of these.
const DIRECT_SPAWN = /io\s*\.\s*popen|os\s*\.\s*execute/;
const SPAWN_OR_DELEGATE = /io\s*\.\s*popen|os\s*\.\s*execute|\bsh\s*\.\s*run\b/;
function helperFiles() {
    return fs.readdirSync(SRC).filter((f) => f.endsWith(".lua"));
}
function readDoc() {
    return fs.readFileSync(DOC, "utf8");
}
/** Registered prefixes in the doc: the first backticked token of each table row, e.g. `web.fetch` -> "web". */
function registeredPrefixes(doc) {
    const out = new Set();
    for (const line of doc.split("\n")) {
        const m = line.match(/^\|\s*`([a-z]+)\./);
        if (m)
            out.add(m[1]);
    }
    return out;
}
describe("Lua Script ONLY rule — static purity audit (RF-50)", () => {
    it("RF-50: direct process spawn (io.popen/os.execute) is confined to the sh transport", () => {
        for (const file of helperFiles()) {
            const src = fs.readFileSync(path.join(SRC, file), "utf8");
            if (file === "sh.lua")
                continue;
            expect(src, `${file} must delegate spawning to sh.run`).not.toMatch(DIRECT_SPAWN);
        }
    });
    it("RF-50: every helper using external binaries OR direct spawn is registered in HELPERS_TO_MODIFY.md", () => {
        const doc = readDoc();
        const prefixes = registeredPrefixes(doc);
        const offenders = [];
        for (const file of helperFiles()) {
            const src = fs.readFileSync(path.join(SRC, file), "utf8");
            if (SPAWN_OR_DELEGATE.test(src)) {
                const prefix = file.replace(/\.lua$/, "");
                if (!prefixes.has(prefix))
                    offenders.push(`${file} (missing row in HELPERS_TO_MODIFY.md)`);
            }
        }
        expect(offenders).toEqual([]);
    });
    it("RF-50: every registered prefix in the doc maps to an existing helper file (no orphan rows)", () => {
        const doc = readDoc();
        const files = new Set(helperFiles().map((f) => f.replace(/\.lua$/, "")));
        for (const prefix of registeredPrefixes(doc)) {
            expect(files.has(prefix), `doc row for '${prefix}' has no matching helper file`).toBe(true);
        }
    });
    it("RF-50: non-transport helpers stay pure Lua — no external binary strings and no spawn", () => {
        const doc = readDoc();
        const prefixes = registeredPrefixes(doc);
        for (const file of helperFiles()) {
            const src = fs.readFileSync(path.join(SRC, file), "utf8");
            const prefix = file.replace(/\.lua$/, "");
            if (prefixes.has(prefix))
                continue; // registered exceptions
            expect(src, `${file} must not spawn or delegate processes`).not.toMatch(SPAWN_OR_DELEGATE);
        }
    });
});
