// tests/unit/clm/size-trailer.test.ts
// RF-CLM-038: size trailer (annotate block when over 50KB / 2000 lines).
import { describe, expect, it } from "vitest";
import { annotateBlockIfOversize, needsTrailer, MAX_BLOCK_BYTES, MAX_BLOCK_LINES, formatTrailer, } from "../../../src/clm/size-trailer.js";
function mkBlock(body, lines) {
    return { id: "b-0", role: "user", protected: false, header: "[0]", body };
}
describe("size-trailer (RF-CLM-038)", () => {
    it("RF-CLM-038: MAX_BLOCK_BYTES is 50000", () => {
        expect(MAX_BLOCK_BYTES).toBe(50000);
    });
    it("RF-CLM-038: MAX_BLOCK_LINES is 2000", () => {
        expect(MAX_BLOCK_LINES).toBe(2000);
    });
    it("RF-CLM-038: needsTrailer returns false for small blocks", () => {
        expect(needsTrailer(mkBlock("short"))).toBe(false);
    });
    it("RF-CLM-038: needsTrailer returns true when block exceeds 50KB", () => {
        const big = "a".repeat(MAX_BLOCK_BYTES + 1);
        expect(needsTrailer(mkBlock(big))).toBe(true);
    });
    it("RF-CLM-038: needsTrailer returns true when block exceeds 2000 lines", () => {
        const many = Array.from({ length: MAX_BLOCK_LINES + 1 }, (_, i) => "x").join("\n");
        expect(needsTrailer(mkBlock(many))).toBe(true);
    });
    it("RF-CLM-038: formatTrailer produces a human-readable trailer", () => {
        const t = formatTrailer({ blockBytes: 60000, totalBytes: 60000, blockLines: 10, totalLines: 10 });
        expect(t).toMatch(/Oversize/);
        expect(t).toMatch(/60000/);
    });
    it("RF-CLM-038: annotateBlockIfOversize returns the block unchanged when small", () => {
        const b = mkBlock("small");
        const out = annotateBlockIfOversize(b);
        expect(out).toBe(b);
    });
    it("RF-CLM-038: annotateBlockIfOversize appends a trailer when over the limit", () => {
        const big = "a".repeat(MAX_BLOCK_BYTES + 1);
        const original = mkBlock(big);
        const out = annotateBlockIfOversize(original);
        expect(out).not.toBe(original);
        expect(out.body).toContain("[Oversize");
    });
});
