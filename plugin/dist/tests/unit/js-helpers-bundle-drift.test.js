// RNF-JSH-06 / spec risk "Bundle regeneration drift": src/js/helpers/index.js
// must be byte-identical to the concatenation of its pack sources.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const ROOT = resolve(import.meta.dirname, "..", "..");
const GEN = resolve(ROOT, "scripts", "gen-js-helpers.mjs");
describe("RF-JSH-04: JS helpers bundle integrity", () => {
    it("RF-JSH-04.1: scripts/gen-js-helpers.mjs exists and reports no drift (--check)", () => {
        expect(existsSync(GEN)).toBe(true);
        const out = execFileSync("node", [GEN, "--check"], { cwd: ROOT, encoding: "utf8" });
        expect(out).toMatch(/ok|up to date/i);
    });
    it("RF-JSH-04.2: index.js registers every pack source present on disk", () => {
        const bundle = readFileSync(resolve(ROOT, "src/js/helpers/index.js"), "utf8");
        for (const pack of ["framework", "fs", "path", "json", "text", "time", "sh", "state"]) {
            expect(bundle).toContain("// " + pack + ".js");
            expect(existsSync(resolve(ROOT, "src/js/helpers", pack + ".js"))).toBe(true);
        }
    });
});
