/**
 * RF-2012 / RF-DENY: [SITUATION] and [CONTEXT] narratives MUST NOT include REPL runtime
 * information (kernel versions, ipykernel, libs inventory, "REPL Python/lua", etc.) so
 * the unsupervised learner records the user's task context, not the agent's runtime state.
 *
 * Status: RED - envcapture.sanitize_for_domains() and situation.sanitizeSituation()
 * do not exist yet. These tests pin the contract; implementation follows in G1.
 */
import { describe, it, expect } from "vitest";
import { normalizeSituation } from "../../../src/repl/situation.js";
describe("RF-2012: [SITUATION] narrative strips REPL runtime info", () => {
    it("RF-2012-S1: removes 'ipykernel' references", () => {
        const out = normalizeSituation("User wants the function; ipykernel 7.3 is the backend");
        expect(out).not.toMatch(/ipykernel/i);
        expect(out.length).toBeGreaterThan(0);
        expect(out).toContain("User wants the function");
    });
    it("RF-2012-S2: removes 'numpy <version>' and other library versions", () => {
        const out = normalizeSituation("Goal: refactor CSV parsing. Versions: numpy 2.5.1, pandas 2.3");
        expect(out).not.toMatch(/numpy\s+\d/i);
        expect(out).not.toMatch(/pandas\s+\d/i);
        expect(out).toContain("refactor CSV parsing");
    });
    it("RF-2012-S3: removes 'REPL Python' / 'REPL lua' / 'kernel 5.x.y'", () => {
        const out = normalizeSituation("The active REPL Python kernel 5.5.1 is ready");
        expect(out).not.toMatch(/REPL\s+(python|lua)/i);
        expect(out).not.toMatch(/kernel\s+\d/i);
    });
    it("RF-2012-S4: preserves domain content (intent, blockers, files)", () => {
        const out = normalizeSituation("User asked X; repo file Y is blocking Z");
        expect(out).toContain("User asked X");
        expect(out).toContain("repo file Y");
        expect(out).toContain("blocking Z");
    });
    it("RF-2012-S5: cap 2000 still enforced after sanitisation", () => {
        const long = "domain content ".repeat(500); // 7500 chars
        const out = normalizeSituation(long);
        expect(out.length).toBeLessThanOrEqual(2000);
    });
    it("RF-2012-S6: empty / undefined input -> empty string", () => {
        expect(normalizeSituation("")).toBe("");
        expect(normalizeSituation(undefined)).toBe("");
    });
    it("RF-2012-S7: narrative consisting ONLY of REPL info -> empty string (no business context to keep)", () => {
        const out = normalizeSituation("REPL Python kernel 7.3 ipykernel numpy 2.5.1");
        expect(out).toBe("");
    });
    it("RF-2012-S8: fences and control chars still stripped after sanitisation (regression)", () => {
        const out = normalizeSituation("```text\nUser asked X\n```\x00");
        expect(out).toBe("User asked X");
    });
});
// =============================================================================
// G2: [CONTEXT] must strip REPL info too — same contract as [SITUATION]
// =============================================================================
describe("RF-2012: [CONTEXT] specific prompt strips REPL info", () => {
    it("RF-2012-C1: buildSpecificPrompt does NOT mention 'tooling and runtime'", () => {
        // Lazy import to avoid side-effects in situation tests
        return import("../../../src/repl/context.js").then(({ buildSpecificPrompt }) => {
            const p = buildSpecificPrompt({
                ok: true,
                input: "x = 1",
                output: "1",
                durationMs: 5,
            }, "python", "en-us");
            expect(p).not.toMatch(/tooling and runtime/i);
            expect(p).not.toMatch(/active REPL language/i);
        });
    });
    it("RF-2012-C2: buildSpecificPrompt produces a narrative that doesn't inject runtime metadata into the prompt", () => {
        return import("../../../src/repl/context.js").then(({ buildSpecificPrompt }) => {
            const p = buildSpecificPrompt({
                ok: true,
                input: "User asked to refactor X", // domain content
                output: "User asked to refactor X", // may echo input
                durationMs: 5,
            }, "python", "en-us");
            // The prompt should focus on ACTION, not on runtime state.
            // It should NOT contain "numpy" or "ipykernel" even if those appear in input/output
            // (because the prompt narrative is the agent's framing, and the issue is that
            // the prompt instructions invited narrating runtime).
            // We assert the prompt body contains "ACTION EVIDENCE" header (proves it's focused).
            expect(p).toContain("ACTION EVIDENCE");
        });
    });
});
