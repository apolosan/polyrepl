// tests/unit/clm/manual-compact.test.ts
// RF-CLM-022, RF-CLM-025: /polyrepl clm compact (manual) reuses overflow guard.
import { describe, it, expect } from "vitest";
import { runManualCompact } from "../../../src/clm/manual-compact.js";
function mkMsg(role, content) {
    return { role, content, timestamp: 0 };
}
function mkBlock(index, role, content, isProtected = false) {
    return {
        index, id: `b-${index}-${role}`, role, protected: isProtected,
        header: `[${index}] ${role}`, body: content, source: mkMsg(role, content),
    };
}
function mkSnapshot(blocks) {
    return {
        version: 1, revision: 1, baselineDigest: "d", documentId: "doc:t:1",
        stableDocument: true, text: blocks.map((b) => b.body).join("\n"),
        messages: blocks.map((b) => b.source), blocks,
    };
}
describe("manual-compact (RF-CLM-022, RF-CLM-025)", () => {
    describe("runManualCompact", () => {
        it("RF-CLM-022: returns ok=true on a successful compact", () => {
            const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
            const r = runManualCompact(mkSnapshot(blocks), { clmEnabled: true });
            expect(r.ok).toBe(true);
        });
        it("RF-CLM-022: reports beforeBlocks and afterBlocks (after < before)", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const r = runManualCompact(mkSnapshot(blocks), { clmEnabled: true });
            expect(r.beforeBlocks).toBe(30);
            expect(r.afterBlocks).toBeLessThan(30);
        });
        it("RF-CLM-022: returns the compacted snapshot in result", () => {
            const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const r = runManualCompact(snap, { clmEnabled: true });
            expect(r.snapshot).toBeDefined();
            expect(r.snapshot?.blocks.length).toBe(r.afterBlocks);
        });
        it("RF-CLM-022: returns ok=false with reason when CLM is disabled", () => {
            const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
            const r = runManualCompact(mkSnapshot(blocks), { clmEnabled: false });
            expect(r.ok).toBe(false);
            expect(r.reason).toMatch(/clm|disabled/i);
        });
        it("RF-CLM-022: returns ok=false with reason when snapshot is empty", () => {
            const r = runManualCompact(mkSnapshot([]), { clmEnabled: true });
            expect(r.ok).toBe(false);
            expect(r.reason).toMatch(/empty|no.*blocks/i);
        });
        it("RF-CLM-025: manual compact reuses getPendingOverflow from per-turn-compact", () => {
            // The result should report pendingOverflow when the original had overflow
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const r = runManualCompact(mkSnapshot(blocks), { clmEnabled: true });
            expect(r.snapshot?.pendingOverflow).toBe(true);
        });
        it("RF-CLM-025: manual compact preserves protected first block", () => {
            const first = mkBlock(0, "user", "first", true);
            const rest = Array.from({ length: 24 }, (_, i) => mkBlock(i + 1, "assistant", "x"));
            const r = runManualCompact(mkSnapshot([first, ...rest]), { clmEnabled: true });
            expect(r.snapshot?.blocks[0]?.id).toBe(first.id);
        });
        it("RF-CLM-025: manual compact reports the same metrics whether the input is over or under threshold", () => {
            // Below threshold: also works (manual is unconditional when CLM is on)
            const blocks = Array.from({ length: 5 }, (_, i) => mkBlock(i, "assistant", "x"));
            const r = runManualCompact(mkSnapshot(blocks), { clmEnabled: true });
            expect(r.ok).toBe(true);
            expect(r.beforeBlocks).toBe(5);
        });
    });
});
