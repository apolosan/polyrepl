// tests/unit/clm/per-turn-compact.test.ts
// RF-24, RF-34: per-turn auto-compact decision + execution.
// RF-24 fires when current turn blocks > MAX_BLOCKS_PER_TURN (default 20).
// RF-34 reuses overflow guard detection so manual and auto paths share the same threshold.
import { describe, it, expect } from "vitest";
import { shouldCompactTurn, compactTurn, getPendingOverflow, MAX_BLOCKS_PER_TURN, } from "../../../src/clm/per-turn-compact.js";
function mkMsg(role, content, ts = 0) {
    return { role, content, timestamp: ts };
}
function mkBlock(index, role, content, isProtected = false) {
    return {
        index, id: `b-${index}-${role}`, role, protected: isProtected,
        header: `[${index}] ${role}`,
        body: content, source: mkMsg(role, content),
    };
}
function mkSnapshot(blocks) {
    return {
        version: 1, revision: 1, baselineDigest: "d", documentId: "doc:test:1",
        stableDocument: true, text: blocks.map((b) => b.body).join("\n"),
        messages: blocks.map((b) => b.source), blocks,
    };
}
describe("per-turn-compact (RF-24, RF-34)", () => {
    describe("shouldCompactTurn", () => {
        // RF-24: trigger when current turn blocks > MAX_BLOCKS_PER_TURN.
        it("RF-24: returns true when current turn blocks exceed MAX_BLOCKS_PER_TURN", () => {
            const blocks = Array.from({ length: MAX_BLOCKS_PER_TURN + 1 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(true);
        });
        it("RF-24: returns false when current turn blocks equal MAX_BLOCKS_PER_TURN", () => {
            const blocks = Array.from({ length: MAX_BLOCKS_PER_TURN }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(false);
        });
        it("RF-24: returns false when current turn blocks below MAX_BLOCKS_PER_TURN", () => {
            const blocks = Array.from({ length: 5 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(false);
        });
        it("RF-24: returns false when CLM is disabled", () => {
            const blocks = Array.from({ length: 100 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCompactTurn(snap, { clmEnabled: false })).toBe(false);
        });
        it("RF-24: returns false on empty snapshot", () => {
            const snap = mkSnapshot([]);
            expect(shouldCompactTurn(snap, { clmEnabled: true })).toBe(false);
        });
        it("RF-24: MAX_BLOCKS_PER_TURN default is 20 (sensible threshold)", () => {
            expect(MAX_BLOCKS_PER_TURN).toBe(20);
        });
    });
    describe("compactTurn", () => {
        it("RF-24: produces a snapshot with fewer blocks than the input", () => {
            const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const out = compactTurn(snap, { clmEnabled: true });
            expect(out.blocks.length).toBeLessThan(snap.blocks.length);
        });
        it("RF-24: preserves the protected first block", () => {
            const first = mkBlock(0, "user", "first", true);
            const rest = Array.from({ length: 24 }, (_, i) => mkBlock(i + 1, "assistant", "x"));
            const snap = mkSnapshot([first, ...rest]);
            const out = compactTurn(snap, { clmEnabled: true });
            expect(out.blocks[0]?.id).toBe(first.id);
        });
        it("RF-24: preserves the protected last block", () => {
            const rest = Array.from({ length: 24 }, (_, i) => mkBlock(i, "assistant", "x"));
            const last = mkBlock(24, "user", "last", true);
            const snap = mkSnapshot([...rest, last]);
            const out = compactTurn(snap, { clmEnabled: true });
            expect(out.blocks[out.blocks.length - 1]?.id).toBe(last.id);
        });
        it("RF-24: sets pendingOverflow flag on the compacted result", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const out = compactTurn(snap, { clmEnabled: true });
            expect(out.pendingOverflow).toBe(true);
        });
    });
    describe("getPendingOverflow (RF-34)", () => {
        it("RF-34: returns true when any single turn has more than MAX_BLOCKS_PER_TURN blocks", () => {
            const blocks = Array.from({ length: 25 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(getPendingOverflow(snap)).toBe(true);
        });
        it("RF-34: returns false when all turns stay under threshold", () => {
            const blocks = Array.from({ length: 10 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(getPendingOverflow(snap)).toBe(false);
        });
        it("RF-34: returns true when any single turn exceeds the limit, regardless of total", () => {
            // user..user turn boundaries: 1 user, 3 assistant, 1 user, 25 assistant
            const blocks = [
                mkBlock(0, "user", "u1"),
                ...Array.from({ length: 3 }, (_, i) => mkBlock(i + 1, "assistant", "a")),
                mkBlock(4, "user", "u2"),
                ...Array.from({ length: 25 }, (_, i) => mkBlock(i + 5, "assistant", "a")),
            ];
            const snap = mkSnapshot(blocks);
            expect(getPendingOverflow(snap)).toBe(true);
        });
    });
});
