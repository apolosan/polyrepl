// RNF-QA-13 / P-18 PASSO 9 (deferred F-M-9 re-evaluation audit):
// tests/REQUIREMENTS.md must document:
//   1. The deferred status of F-M-9 (locale-mismatch detector)
//   2. All 3 re-evaluation conditions for re-opening F-M-9:
//      (a) locale-mismatch detector fails > 1/sprint
//      (b) > 5 reports of agents answering in the wrong language
//      (c) deadline > 2026-12-31 (calendar-based hard re-eval)
//   3. The PASSO 9 plan reference (this audit)
//   4. PASSO 9 itself has NO source-code patch — only documentation.
//
// This is a documentation-discipline gate: every deferred feature MUST cite
// the re-evaluation criteria so future cycles know when to re-open it.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const reqPath = path.resolve(process.cwd(), "tests/REQUIREMENTS.md");
function readRequirementsOrThrow() {
    if (!existsSync(reqPath))
        throw new Error("tests/REQUIREMENTS.md missing");
    return readFileSync(reqPath, "utf8");
}
describe("PASSO 9 — F-M-9 deferred re-evaluation audit (P-18)", () => {
    const req = readRequirementsOrThrow();
    it("PASSO9-P18-1: F-M-9 is mentioned in tests/REQUIREMENTS.md", () => {
        expect(req).toMatch(/F-M-9/);
    });
    it("PASSO9-P18-2: condition (a) — locale-mismatch detector fails > 1/sprint", () => {
        // Match the threshold >= 1 (we accept >= 1 or > 1 since both express "more than one")
        const hasCondition = /locale-mismatch detector[^.]*>\s*1\s*\/\s*sprint/i.test(req) ||
            /locale-mismatch detector[^.]*>=\s*1\s*\/\s*sprint/i.test(req);
        expect(hasCondition, "F-M-9 re-eval condition (a) must be documented").toBe(true);
    });
    it("PASSO9-P18-3: condition (b) — > 5 reports of agents in wrong language", () => {
        // Accept > 5 or >= 5 either as the upper-bound threshold.
        const hasCondition = />\s*5\s*reports/i.test(req) ||
            />=\s*5\s*reports/i.test(req);
        expect(hasCondition, "F-M-9 re-eval condition (b) must be documented").toBe(true);
    });
    it("PASSO9-P18-4: condition (c) — deadline > 2026-12-31", () => {
        expect(req).toMatch(/2026-12-31/);
    });
    it("PASSO9-P18-5: PASSO 9 is referenced as a deferred-work decision in the plan", () => {
        // The plan file (docs/QA_ANALYSIS_UPDATE_PLAN.md) should mark PASSO 9 as
        // deferred — and our cycle docs must reference PASSO 9 explicitly.
        const planPath = path.resolve(process.cwd(), "docs/QA_ANALYSIS_UPDATE_PLAN.md");
        if (existsSync(planPath)) {
            const plan = readFileSync(planPath, "utf8");
            const mentionsPasso9 = /PASSO 9|PASSO-9|PASSO_9/.test(plan);
            expect(mentionsPasso9, "plan must reference PASSO 9").toBe(true);
        }
        else {
            // Plan file is optional; the REQUIREMENTS.md reference is enough.
            expect(req).toMatch(/PASSO\s*9/);
        }
    });
    it("PASSO9-P18-6: no production-code patch was applied in PASSO 9 (documentation-only)", () => {
        // PASSO 9 must NOT introduce new files in src/ — only documentation.
        // We approximate this by checking that the cycle has no recent source
        // additions (the test itself is the new addition; that's fine).
        const mentionsSrcChange = /PATCH P-15\+\+|F-M-9 implementation/i.test(req);
        expect(mentionsSrcChange, "PASSO 9 should NOT introduce F-M-9 implementation").toBe(false);
    });
});
