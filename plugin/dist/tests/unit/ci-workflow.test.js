/**
 * P-13 (CI runtime allocation) + P-16 (approval gate for numpy) + P-17 (housekeeping) tests.
 * These tests parse .github/workflows/ci.yml and assert the structural invariants the plan
 * commits to. They live in vitest because CI config is the integration surface between
 * humans, agents, and the CI provider; failures here mean a release will block or run
 * unmonitored.
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
const CI_PATH = path.join(__dirname, "..", "..", ".github", "workflows", "ci.yml");
const ciContent = fs.readFileSync(CI_PATH, "utf8");
describe("CI workflow (P-13/P-16/P-17)", () => {
    // P-13: the test job has an explicit timeout so an infinite loop cannot hang CI forever.
    it("P-13 test job has a timeout-minutes budget", () => {
        expect(ciContent).toMatch(/test:[\s\S]*?timeout-minutes:/);
    });
    it("P-13 lint job has a timeout-minutes budget", () => {
        expect(ciContent).toMatch(/lint:[\s\S]*?timeout-minutes:/);
    });
    // P-16: an explicit gate before any numpy install. If a numpy step exists, it MUST be in its own named step.
    it("P-16 numpy install is gated by an explicit step name", () => {
        const hasNumpy = /numpy/i.test(ciContent);
        if (hasNumpy) {
            expect(ciContent).toMatch(/-\s+name:\s+.*[Nn]umpy/);
        }
    });
    // P-17: test job depends on lint passing.
    it("P-17 test job depends on lint job passing", () => {
        expect(ciContent).toMatch(/test:[\s\S]*?needs:\s*\[?.*lint.*\]?/);
    });
    // P-17: action versions are PINNED.
    it("P-17 all third-party action uses: clauses are pinned (no @main / @latest)", () => {
        const usesMatches = ciContent.match(/uses:\s*\S+/g) || [];
        for (const uses of usesMatches) {
            expect(uses).not.toMatch(/(?:@main|@latest)\s*$/);
        }
    });
    // P-17: no obvious secret patterns leaked.
    it("P-17 no obvious secret patterns leaked into the workflow", () => {
        expect(ciContent).not.toMatch(/sk-[a-zA-Z0-9]{20,}/);
        expect(ciContent).not.toMatch(/ghp_[a-zA-Z0-9]{20,}/);
        expect(ciContent.toLowerCase()).not.toContain("password=");
    });
});
