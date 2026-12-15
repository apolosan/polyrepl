// RF-QA-12 / RNF-QA-11 PASSO 7 (P-10 + P-15 + P-18):
// tests/REQUIREMENTS.md must contain an "RF-FIX-LIB matrix" section with
// 12 entries (RF-FIX-LIB-01..12), each mapping to a test file. P-18 re-evaluation
// criteria must be documented. tests/unit/rlm/ must contain at least 5 smoke
// tests covering the required areas (orchestrator, chunking, llm-query,
// redact, memory-store).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
const requirementsPath = path.resolve(process.cwd(), "tests/REQUIREMENTS.md");
const rlmDir = path.resolve(process.cwd(), "tests/unit/rlm");
function readRequirements() {
    if (!existsSync(requirementsPath))
        throw new Error(`REQUIREMENTS.md missing: ${requirementsPath}`);
    return readFileSync(requirementsPath, "utf8");
}
function listRlmTests() {
    if (!existsSync(rlmDir))
        return [];
    return readdirSync(rlmDir)
        .filter((f) => f.endsWith(".test.ts"))
        .map((f) => f.replace(/\.test\.ts$/, ""));
}
describe("PASSO 7 — RF-FIX-LIB matrix in REQUIREMENTS.md (P-15)", () => {
    const req = readRequirements();
    it("PASSO7-P15-1: REQUIREMENTS.md contains an `## RF-FIX-LIB matrix` section", () => {
        expect(req).toMatch(/^##\s+RF-FIX-LIB\s+matrix/m);
    });
    it("PASSO7-P15-2: at least 12 RF-FIX-LIB-NN identifiers are defined (RF-FIX-LIB-01..12)", () => {
        const ids = new Set();
        for (const m of req.matchAll(/RF-FIX-LIB-(\d+)/g)) {
            ids.add(m[1]);
        }
        expect(ids.size).toBeGreaterThanOrEqual(12);
        for (let i = 1; i <= 12; i++) {
            expect(ids.has(i.toString().padStart(2, "0")), `RF-FIX-LIB-${String(i).padStart(2, "0")} missing`).toBe(true);
        }
    });
    it("PASSO7-P15-3: each RF-FIX-LIB-NN entry maps to a test file in tests/unit/rlm/", () => {
        // Each RF-FIX-LIB-NN should appear in a row of the form:
        //   | RF-FIX-LIB-NN | <description> | tests/unit/rlm/<file>.test.ts |
        const rlmTests = listRlmTests();
        expect(rlmTests.length, "tests/unit/rlm/ must have at least 5 test files already").toBeGreaterThanOrEqual(5);
        for (let i = 1; i <= 12; i++) {
            const id = `RF-FIX-LIB-${String(i).padStart(2, "0")}`;
            // Match a row containing the RF id and at least one *.test.ts filename.
            const rowPattern = new RegExp(`\\|\\s*${id}\\b[^|]*\\|[^|]*\\|[^|]*\\|[^|]*\\.test\\.ts`, "m");
            const hasRow = rowPattern.test(req);
            // Or: a less strict form: the id appears AND a *.test.ts path appears nearby.
            const loosePattern = new RegExp(`\\|\\s*${id}\\b[\\s\\S]{0,200}\\.test\\.ts`, "m");
            const hasLoose = loosePattern.test(req);
            expect(hasRow || hasLoose, `${id} must be mapped to a .test.ts file in the matrix`).toBe(true);
        }
    });
});
describe("PASSO 7 — RLM smoke test coverage (P-10)", () => {
    const rlmTests = listRlmTests();
    it("PASSO7-P10-1: tests/unit/rlm/ contains at least 5 .test.ts files", () => {
        expect(rlmTests.length).toBeGreaterThanOrEqual(5);
    });
    // 2026-10-20: "orchestrator" was dropped — the module and its smoke test were removed with
    // the [SUBTASKS] feature (Restriction 15 exception (d)). The remaining RLM surfaces are pinned.
    it("PASSO7-P10-2: required smoke tests exist (chunking, llm-query, redact, memory-store)", () => {
        const required = ["chunking", "llm-query", "redact", "memory-store"];
        for (const smoke of required) {
            expect(rlmTests, `required smoke test "${smoke}" must exist`).toContain(smoke);
        }
    });
});
describe("PASSO 7 — P-18 re-evaluation criterion documented", () => {
    const req = readRequirements();
    it("PASSO7-P18-1: REQUIREMENTS.md documents the F-M-9 re-evaluation criterion", () => {
        // The criterion: re-open F-M-9 if (a) locale-mismatch detector fails >1/sprint,
        // (b) >5 reports of agents in wrong language, or (c) >2026-12-31.
        // We accept any prose that mentions at least two of these conditions.
        const hasDetectorFails = /locale-mismatch detector.*>\s*1\/sprint|>\s*1\/sprint.*locale-mismatch/i.test(req);
        const hasReports = />\s*5\s*reports/i.test(req);
        const hasDeadline = />\s*2026-12-31|2026-12-31.*re-?open/i.test(req);
        const matched = [hasDetectorFails, hasReports, hasDeadline].filter(Boolean).length;
        expect(matched, "at least 2 of the 3 P-18 re-evaluation conditions must be documented").toBeGreaterThanOrEqual(2);
    });
});
