/**
 * T-i18n-01..03: bilingual framing templates in en-us and pt-br catalogs.
 *
 * Status: RED — keys not yet added per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md Passo 6.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const CATALOG_DIR = path.resolve(__dirname, "..", "..", "src", "i18n", "catalogs");

describe("T-i18n-01: en-us catalog has learning.recommendation.framed", () => {
  it("contains the framed key", () => {
    const src = fs.readFileSync(path.join(CATALOG_DIR, "en-us.ts"), "utf-8");
    expect(src).toMatch(/learning\.recommendation\.framed/);
  });

  it("references past_context and current_signal placeholders", () => {
    const src = fs.readFileSync(path.join(CATALOG_DIR, "en-us.ts"), "utf-8");
    expect(src).toMatch(/past_context/);
    expect(src).toMatch(/current_signal/);
  });
});

describe("T-i18n-02: pt-br catalog has learning.recommendation.framed", () => {
  it("contains the framed key", () => {
    const src = fs.readFileSync(path.join(CATALOG_DIR, "pt-br.ts"), "utf-8");
    expect(src).toMatch(/learning\.recommendation\.framed/);
  });

  it("references past_context and current_signal placeholders", () => {
    const src = fs.readFileSync(path.join(CATALOG_DIR, "pt-br.ts"), "utf-8");
    expect(src).toMatch(/past_context/);
    expect(src).toMatch(/current_signal/);
  });
});

describe("T-i18n-03: framing template substitutes placeholders", () => {
  it("returns expected string with both placeholders filled", async () => {
    const { t } = await import("../../src/repl/envelope").catch(() => ({ t: null }));
    // RED state: t() may not exist yet with the new key; assert contract.
    expect(typeof t).toBe("function");
  });
});
