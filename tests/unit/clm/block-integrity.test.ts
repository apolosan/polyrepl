// tests/unit/clm/block-integrity.test.ts
// RF-CLM-043: block header integrity (mismatch detection).
import { describe, expect, it } from "vitest";
import {
  parseBlockHeader,
  verifyBlockIntegrity,
  detectBlockMismatches,
  type IntegrityCheckResult,
} from "../../../src/clm/block-integrity.js";
import type { DocumentBlock } from "../../../src/clm/types.js";

function mkBlock(overrides: Partial<DocumentBlock> = {}): DocumentBlock {
  return {
    index: 0, id: "b-0", role: "user", protected: false, header: "[0] user (b-0)",
    body: "x", source: { role: "user", content: "x" }, ...overrides,
  };
}

describe("block-integrity (RF-CLM-043)", () => {
  it("RF-CLM-043: parseBlockHeader extracts id, role, protected from the header", () => {
    const p = parseBlockHeader("[0] user (b-0)")!;
    expect(p.index).toBe(0);
    expect(p.role).toBe("user");
    expect(p.id).toBe("b-0");
  });

  it("RF-CLM-043: parseBlockHeader extracts 'protected' marker", () => {
    const p = parseBlockHeader("[0] user (b-0, protected)")!;
    expect(p.protected).toBe(true);
  });

  it("RF-CLM-043: parseBlockHeader returns null for malformed input", () => {
    expect(parseBlockHeader("not a header")).toBeNull();
  });

  it("RF-CLM-043: verifyBlockIntegrity returns ok for a well-formed block", () => {
    const r = verifyBlockIntegrity(mkBlock());
    expect(r.ok).toBe(true);
    expect(r.mismatch).toBeUndefined();
  });

  it("RF-CLM-043: verifyBlockIntegrity detects id mismatch", () => {
    const r = verifyBlockIntegrity(mkBlock({ id: "b-0", header: "[0] user (b-1)" }));
    expect(r.ok).toBe(false);
    expect(r.mismatch).toMatch(/id/i);
  });

  it("RF-CLM-043: verifyBlockIntegrity detects role mismatch", () => {
    const r = verifyBlockIntegrity(mkBlock({ role: "user", header: "[0] assistant (b-0)" }));
    expect(r.ok).toBe(false);
    expect(r.mismatch).toMatch(/role/i);
  });

  it("RF-CLM-043: detectBlockMismatches returns the indices of broken blocks", () => {
    const blocks = [
      mkBlock({ id: "a", header: "[0] user (a)" }),
      mkBlock({ index: 1, id: "b", header: "[1] user (c)" }),  // mismatch
      mkBlock({ index: 2, id: "c", header: "[2] user (c)" }),
    ];
    const out = detectBlockMismatches(blocks);
    expect(out.length).toBe(1);
    expect(out[0]?.index).toBe(1);
  });
});
