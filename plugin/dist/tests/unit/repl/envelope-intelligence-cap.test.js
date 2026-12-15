// tests/unit/repl/envelope-intelligence-cap.test.ts
// RF-308 + audit patch P-03 sub-step 10.1: hard cap 600 chars + truncation marker.
import { describe, expect, it } from "vitest";
import { renderIntelligenceSection } from "../../../src/repl/envelope.js";
describe("envelope [INTELLIGENCE] section (RF-308 + P-03)", () => {
    it("P-03: returns empty string when flag is OFF", () => {
        const out = renderIntelligenceSection({ advice: { missing_imports: ["x"], risk_flags: ["Y"], suggested_helpers: [] } }, { flagOn: false });
        expect(out).toBe("");
    });
    it("P-03: returns empty string when payload is null", () => {
        expect(renderIntelligenceSection(null)).toBe("");
    });
    it("P-03: renders <none> when payload has all-empty fields", () => {
        const out = renderIntelligenceSection({ advice: { missing_imports: [], risk_flags: [], suggested_helpers: [] } });
        expect(out).toContain("(none)");
    });
    it("P-03: 600-char cap: over 600 chars triggers truncation marker", () => {
        const bigRisk = "X".repeat(800);
        const out = renderIntelligenceSection({ advice: { missing_imports: [], risk_flags: [bigRisk], suggested_helpers: [] } });
        expect(out).toContain("[truncated:");
    });
    it("P-03: top-5 risk limiting (F-H02): 12 risks -> 5 shown + footer", () => {
        const risks = Array.from({ length: 12 }, (_, i) => "RISK_" + i);
        const out = renderIntelligenceSection({ advice: { missing_imports: [], risk_flags: risks, suggested_helpers: [] } });
        expect(out).toContain("RISK_0");
        expect(out).toContain("RISK_4");
        expect(out).not.toContain("RISK_5");
        expect(out).toContain("advisor_rate_limited: 7 more");
    });
});
