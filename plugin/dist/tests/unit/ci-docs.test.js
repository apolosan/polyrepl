// RF-QA-09 / RNF-QA-09 PASSO 5 (P-17): docs/CI.md must document
//   - the pinned oven-sh/setup-bun version
//   - the cache key/path
//   - the 3-job structure
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const ciDocsPath = path.resolve(process.cwd(), "docs/CI.md");
function readCiDocs() {
    if (!existsSync(ciDocsPath)) {
        throw new Error(`docs file missing: ${ciDocsPath}`);
    }
    return readFileSync(ciDocsPath, "utf8");
}
describe("PASSO 5 — docs/CI.md (P-17)", () => {
    it("PASSO5-CIDOC-1: docs/CI.md exists", () => {
        expect(existsSync(ciDocsPath), `expected ${ciDocsPath} to exist`).toBe(true);
    });
    it("PASSO5-CIDOC-2: docs/CI.md is non-empty", () => {
        const d = readCiDocs();
        expect(d.trim().length).toBeGreaterThan(200);
    });
    it("PASSO5-CIDOC-3: docs/CI.md documents pinned oven-sh/setup-bun version", () => {
        const d = readCiDocs();
        expect(d).toMatch(/oven-sh\/setup-bun@v?\d+\.\d+\.\d+/);
    });
    it("PASSO5-CIDOC-4: docs/CI.md documents bun install cache path", () => {
        const d = readCiDocs();
        expect(d).toMatch(/~\/\.bun\/install\/cache|bun install cache/);
    });
    it("PASSO5-CIDOC-5: docs/CI.md documents the 3 jobs (install, lint, test)", () => {
        const d = readCiDocs();
        expect(d).toMatch(/install/);
        expect(d).toMatch(/lint/);
        expect(d).toMatch(/test/);
    });
});
