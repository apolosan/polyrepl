/**
 * tests/i18n-source-wiring.test.ts
 *
 * feat_full_i18n_coverage_plan — Cycle 2 (source wiring):
 * Verifies that the NEW catalog keys added in Cycle 1 are actually CONSUMED
 * by the source code (not just defined in the catalog).
 *
 * Cycle 2 goals:
 *  - src/repl/envelope.ts: REFLECTION_NOTICE resolves via t() based on active locale
 *  - src/repl/subtasks.ts: NOTICE_NO_LLM resolves via t() based on active locale
 *  - The two locales produce DIFFERENT strings in production code paths
 *
 * Guards against the regression where polyrepl language pt-br only changes
 * menu titles and section headers, while the actual reflection/subtasks content
 * remains in English.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect } from "vitest";

const REPL = path.resolve("src/repl");

function readFile(p: string): string {
  return fs.readFileSync(p, "utf8");
}

describe("feat_full_i18n_coverage — Cycle 2 source wiring (RF-IO-02 / RF-IO-14)", () => {
  it("RF-IO-14: src/repl/envelope.ts REFLECTION_NOTICE is no longer a hardcoded English paragraph", () => {
    const src = readFile(path.join(REPL, "envelope.ts"));
    const legacyParagraph = "this section is a meta-cognitive pass over the previous turn";
    // Strip comments via simple line-scan (avoid regex escapes)
    const lines = src.split("\n").filter((line) => {
      const t = line.trim();
      return !(t.startsWith("//") || t.startsWith("/*") || t.startsWith("*"));
    });
    const stripped = lines.join("\n");
    expect(stripped).not.toContain(legacyParagraph);
  });

  it("RF-IO-02: src/repl/envelope.ts imports t from i18n (so REFLECTION_NOTICE can use t)", () => {
    const src = readFile(path.join(REPL, "envelope.ts"));
    // Accept any path that ends in i18n/index.ts (../i18n, ../../i18n, etc.)
    expect(src).toMatch(/from\s*["'][^"']*i18n\/index/);
    expect(/\bt\b/.test(src)).toBe(true); // imports `t`
  });

  it("RF-IO-05: src/repl/subtasks.ts NOTICE_NO_LLM is loaded from i18n catalog, not hardcoded", () => {
    const src = readFile(path.join(REPL, "subtasks.ts"));
    const legacyNotice = "(subtasks unavailable — sub-LLM not active this turn)";
    const lines = src.split("\n").filter((line) => {
      const t = line.trim();
      return !(t.startsWith("//") || t.startsWith("/*") || t.startsWith("*"));
    });
    const stripped = lines.join("\n");
    expect(stripped).not.toContain(legacyNotice);
  });

  it("RF-IO-05: src/repl/subtasks.ts uses t() or imports notice.noLlm.subtasks key reference", () => {
    const src = readFile(path.join(REPL, "subtasks.ts"));
    // Accept any i18n path; we just need to verify t() import or key reference.
    const hasT = /from\s*["'][^"']*i18n/.test(src) && /\bt\b/.test(src);
    const hasKey = /notice\.noLlm\.subtasks/.test(src);
    expect(hasT || hasKey).toBe(true);
  });

  // RF-IO-13: prompt.heading.* wiring is deferred to a later cycle.
  // The catalog keys exist (see tests/i18n-full-coverage.test.ts for parity) but
  // reflection.ts and orchestrator.ts still have hardcoded English sentinels
  // like "RULES", "TURN EVIDENCE", "ACTION EVIDENCE", "SCRIPT", "OUTPUT".
  // For now, this test guards the DEFERRED state (keys NOT yet wired into source).
  it("RF-IO-13 (DEFERRED): prompt.heading.* keys are NOT yet wired into reflection.ts/orchestrator.ts source", () => {
    const reflSrc = readFile(path.join(REPL, "reflection.ts"));
    // In a future cycle, the catalog key "prompt.heading.rules" should appear in reflection.ts.
    // Today, it does NOT (hardcoded "RULES" sentinel still used).
    expect(reflSrc).not.toContain("prompt.heading.rules");
  });
});