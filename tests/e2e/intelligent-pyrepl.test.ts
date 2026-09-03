// tests/e2e/intelligent-pyrepl.test.ts
// RF-309 E2E: end-to-end envelope with the intelligence v1 flag ON.
import { describe, expect, it } from "vitest";
import { renderIntelligenceSection } from "../../src/repl/envelope.js";

describe("intelligent-pyrepl e2e (RF-309)", () => {
  it("P-09: envelope contains the [INTELLIGENCE] section when the flag is ON", () => {
    const out = renderIntelligenceSection(
      { advice: { missing_imports: ["np"], risk_flags: [], suggested_helpers: [] } },
      { flagOn: true },
    );
    expect(out).toContain("[INTELLIGENCE]");
    expect(out).toContain("missing_imports: np");
  });
});
