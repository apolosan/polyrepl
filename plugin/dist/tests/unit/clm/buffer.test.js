// tests/unit/clm/buffer.test.ts
// F-03 / P-03: edit operations buffer is capped at 100 ops/turn to prevent local DoS.
// Beyond the cap, the API returns an explicit refusal (not silent overflow).
import { beforeEach, describe, expect, it } from "vitest";
import { ClmEditBuffer, MAX_OPS_PER_TURN } from '../../../src/clm/buffer.js';
describe("clm/buffer (F-03 / P-03)", () => {
    let buf;
    beforeEach(() => { buf = new ClmEditBuffer(); });
    it("F-03/P-03: MAX_OPS_PER_TURN is exactly 100", () => {
        expect(MAX_OPS_PER_TURN).toBe(100);
    });
    it("F-03: push() accepts up to 100 ops returning ok=true", () => {
        for (let i = 0; i < MAX_OPS_PER_TURN; i++) {
            expect(buf.push({ kind: "edit", block_id: "b" + i, body: "x" }).ok).toBe(true);
        }
        expect(buf.size()).toBe(MAX_OPS_PER_TURN);
    });
    it("F-03: the 101st op is refused with explicit reason (no silent overflow)", () => {
        for (let i = 0; i < MAX_OPS_PER_TURN; i++)
            buf.push({ kind: "edit", block_id: "b" + i, body: "x" });
        const r = buf.push({ kind: "edit", block_id: "overflow", body: "x" });
        expect(r.ok).toBe(false);
        if (!r.ok)
            expect(r.reason).toMatch(/limit|100|ops|turn/i);
    });
    it("F-03: drain() returns the buffered ops and resets the buffer", () => {
        buf.push({ kind: "edit", block_id: "a", body: "1" });
        buf.push({ kind: "add", new_id: "new-x", role: "note", body: "2" });
        const ops = buf.drain();
        expect(ops).toHaveLength(2);
        expect(buf.size()).toBe(0);
    });
    it("F-03: drain() returns empty array when nothing was buffered", () => {
        expect(buf.drain()).toEqual([]);
    });
    it("F-03: drain() can be called repeatedly without re-emitting ops", () => {
        buf.push({ kind: "edit", block_id: "a", body: "1" });
        const a = buf.drain();
        const b = buf.drain();
        expect(a).toHaveLength(1);
        expect(b).toEqual([]);
    });
});
