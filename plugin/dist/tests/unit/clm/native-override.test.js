// tests/unit/clm/native-override.test.ts
// RF-26, RF-31, RF-40: cancel Pi's native compaction when CLM is active and an
// overflow is pending; route the compact through CLM. strictSteering forces
// override regardless of overflow state.
import { describe, it, expect } from "vitest";
import { shouldCancelNativeCompaction, getCompactOverride, } from "../../../src/clm/native-override.js";
function mkMsg(role, content) {
    return { role, content, timestamp: 0 };
}
function mkBlock(index, role, content) {
    return { index, id: `b-${index}`, role, protected: false, header: `[${index}]`, body: content, source: mkMsg(role, content) };
}
function mkSnapshot(blocks) {
    return { version: 1, revision: 1, baselineDigest: "d", documentId: "doc:t:1", stableDocument: true, text: "", messages: blocks.map((b) => b.source), blocks };
}
describe("native-override (RF-26, RF-31, RF-40)", () => {
    describe("shouldCancelNativeCompaction", () => {
        it("RF-26: returns true when CLM is on AND overflow is pending", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCancelNativeCompaction({ clmEnabled: true, snapshot: snap, strictSteering: false })).toBe(true);
        });
        it("RF-26: returns false when CLM is off (native path stays)", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCancelNativeCompaction({ clmEnabled: false, snapshot: snap, strictSteering: false })).toBe(false);
        });
        it("RF-26: returns false when CLM is on but no overflow is pending", () => {
            const blocks = Array.from({ length: 5 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCancelNativeCompaction({ clmEnabled: true, snapshot: snap, strictSteering: false })).toBe(false);
        });
        it("RF-31: strictSteering forces cancel even with no overflow", () => {
            const blocks = Array.from({ length: 5 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            expect(shouldCancelNativeCompaction({ clmEnabled: true, snapshot: snap, strictSteering: true })).toBe(true);
        });
    });
    describe("getCompactOverride", () => {
        it("RF-40: returns {cancel:true, useClm:true} when CLM on + overflow", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const r = getCompactOverride({ clmEnabled: true, snapshot: snap, strictSteering: false });
            expect(r).toEqual({ cancel: true, useClm: true });
        });
        it("RF-40: returns {cancel:false, useClm:false} when CLM off", () => {
            const blocks = Array.from({ length: 30 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const r = getCompactOverride({ clmEnabled: false, snapshot: snap, strictSteering: false });
            expect(r).toEqual({ cancel: false, useClm: false });
        });
        it("RF-40: returns {cancel:false, useClm:false} when CLM on but no overflow", () => {
            const blocks = Array.from({ length: 5 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const r = getCompactOverride({ clmEnabled: true, snapshot: snap, strictSteering: false });
            expect(r).toEqual({ cancel: false, useClm: false });
        });
        it("RF-31, RF-40: strictSteering forces {cancel:true, useClm:true} regardless of overflow", () => {
            const blocks = Array.from({ length: 2 }, (_, i) => mkBlock(i, "assistant", "x"));
            const snap = mkSnapshot(blocks);
            const r = getCompactOverride({ clmEnabled: true, snapshot: snap, strictSteering: true });
            expect(r).toEqual({ cancel: true, useClm: true });
        });
    });
});
