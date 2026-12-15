// tests/unit/polyrepl-esm-compat.test.ts
//
// RF-188: `rememberLanguage`/`recallLanguage` MUST be ESM-compatible.
//   The compiled `dist/tools/polyrepl.js` is loaded by the runtime as ESM
//   because `package.json` has `"type": "module"`. Lazy `require("node:fs")`
//   / `require("node:path")` calls inside those functions throw
//   `ReferenceError: require is not defined` under Node, and the empty
//   `catch {}` block silently swallows the error — making the persistence
//   a no-op in production (pi runs on Node v24, not Bun).
//
// These tests assert BOTH that the functions actually persist (functional
// round-trip under a tmp dir) AND that the source code is free of the
// lazy-require pattern and of empty `catch` blocks.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("RF-188: rememberLanguage/recallLanguage ESM compatibility", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-rf188-"));
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    // RF-188.1: rememberLanguage writes a well-formed JSON file with the chosen language
    it("RF-188.1: rememberLanguage writes a well-formed JSON file with the chosen language", async () => {
        const mod = await import("../../src/tools/polyrepl.js");
        mod.rememberLanguage("lua", tmpDir);
        const target = path.join(tmpDir, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(target)).toBe(true);
        const data = JSON.parse(fs.readFileSync(target, "utf-8"));
        expect(data).toEqual({ __polyrepl_last_used_language__: "lua" });
    });
    // RF-188.2: recallLanguage round-trips with rememberLanguage
    it("RF-188.2: recallLanguage round-trips with rememberLanguage", async () => {
        const mod = await import("../../src/tools/polyrepl.js");
        mod.rememberLanguage("python", tmpDir);
        expect(mod.recallLanguage(tmpDir)).toBe("python");
        mod.rememberLanguage("lua", tmpDir);
        expect(mod.recallLanguage(tmpDir)).toBe("lua");
    });
    // RF-188.3: source MUST NOT use lazy `require("node:fs")` or `require("node:path")`
    it("RF-188.3: src/tools/polyrepl.ts source has no lazy require of node:fs or node:path", () => {
        const src = fs.readFileSync("src/tools/polyrepl.ts", "utf-8");
        expect(src).not.toMatch(/require\(\s*["']node:fs["']\s*\)/);
        expect(src).not.toMatch(/require\(\s*["']node:path["']\s*\)/);
    });
    // RF-188.4: errors MUST be visible — every catch block must contain a real
    // statement (console.warn / console.error / throw), not just a comment.
    it("RF-188.4: every catch block in polyrepl.ts surfaces the error (no silent swallow)", () => {
        const src = fs.readFileSync("src/tools/polyrepl.ts", "utf-8");
        const re = /catch\s*(?:\([^)]*\))?\s*\{([\s\S]*?)\}/g;
        const offenders = [];
        let m;
        while ((m = re.exec(src)) !== null) {
            const body = m[1]
                .replace(/\/\/[^\n]*/g, "")
                .replace(/\/\*[\s\S]*?\*\//g, "")
                .trim();
            if (body.length === 0)
                offenders.push(m[0]);
        }
        expect(offenders).toEqual([]);
    });
    // RF-188.node: end-to-end proof that the COMPILED dist works under Node, not just Bun.
    // This test alone proves the regression class: if `dist/tools/polyrepl.js` still
    // contains a lazy `require("node:fs")`, this test fails on Node.
    it("RF-188.node: rememberLanguage/recallLanguage round-trip works under pure Node", () => {
        const script = `
import { rememberLanguage, recallLanguage } from "./dist/tools/polyrepl.js";
import * as fs from "node:fs";
import * as path from "node:path";
const dir = ${JSON.stringify(tmpDir).replace(/\\/g, "\\\\")};
try {
  rememberLanguage("lua", dir);
  const target = path.join(dir, ".agent", "polyrepl-state.json");
  const content = fs.readFileSync(target, "utf-8");
  const recalled = recallLanguage(dir);
  process.stdout.write("OK:" + JSON.stringify({ content: content.trim(), recalled }));
} catch (e) {
  process.stdout.write("ERR:" + (e && e.message ? e.message : String(e)));
}
`;
        const out = execFileSync("node", ["--input-type=module", "-e", script], {
            encoding: "utf-8",
            cwd: process.cwd(),
        }).trim();
        expect(out.startsWith("OK:")).toBe(true);
        const payload = JSON.parse(out.slice(3));
        expect(payload.content).toBe('{"__polyrepl_last_used_language__":"lua"}');
        expect(payload.recalled).toBe("lua");
    }, 30_000);
});
