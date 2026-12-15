// tests/unit/clm/mirror-snapshot.test.ts
// D3 in proposal: sub-LLMs read a MirrorSnapshot view (NOT raw file).
// Headers are always safe; bodies are exposed ONLY on demand and ONLY after
// F-02 redaction (P-02).
import { describe, expect, it } from "vitest";
import { makeMirrorSnapshot } from '../../../src/clm/mirror-snapshot.js';
const snap = {
    version: 1,
    revision: 7,
    baselineDigest: "abc",
    documentId: "doc-1",
    stableDocument: true,
    text: "[[LIVE_CONTEXT v=1 r=7]]\n[[CTX_TURN ...]]",
    messages: [],
    blocks: [
        { index: 0, id: "b-0", role: "user", protected: true,
            header: "[0] user (b-0, protected)", body: "sk-leak-1234", source: { role: "user", content: "x" } },
        { index: 1, id: "b-1", role: "assistant", protected: false,
            header: "[1] assistant (b-1)", body: "ok", source: { role: "assistant", content: "x" } },
    ],
};
describe("clm/mirror-snapshot (D3)", () => {
    it("returns headers with id/role/index/protected and no body", () => {
        const ms = makeMirrorSnapshot(snap, "sess-1");
        expect(ms.meta.sessionId).toBe("sess-1");
        expect(ms.meta.revision).toBe(7);
        expect(ms.headers).toHaveLength(2);
        expect(ms.headers[0]).toEqual({ id: "b-0", role: "user", index: 0, protected: true });
        expect(ms.headers[1]).toEqual({ id: "b-1", role: "assistant", index: 1, protected: false });
    });
    it("bodiesById returns bodies only for requested ids (under-demand)", () => {
        const ms = makeMirrorSnapshot(snap, "sess-1");
        const out = ms.bodiesById(["b-0"]);
        expect(out.get("b-0")).toBe("sk-[REDACTED]"); // P-02 redacts secrets
        expect(out.has("b-1")).toBe(false);
    });
    it("bodiesById redacts bearer tokens in bodies", () => {
        const s2 = {
            ...snap,
            blocks: [
                { index: 0, id: "b-A", role: "user", protected: false,
                    header: "[0]", body: "auth: Bearer xyz.qrs.tuv", source: { role: "user", content: "x" } },
            ],
        };
        const ms = makeMirrorSnapshot(s2, "s");
        expect(ms.bodiesById(["b-A"]).get("b-A")).toContain("Bearer [REDACTED]");
        expect(ms.bodiesById(["b-A"]).get("b-A")).not.toContain("xyz.qrs.tuv");
    });
    it("bodiesById returns empty map for unknown id", () => {
        const ms = makeMirrorSnapshot(snap, "s");
        expect(ms.bodiesById(["unknown"]).size).toBe(0);
    });
    it("bodiesById returns immutable ReadonlyMap (no mutation surface)", () => {
        const ms = makeMirrorSnapshot(snap, "s");
        const m = ms.bodiesById(["b-0"]);
        expect(() => m.set("b-0", "y")).toThrow();
    });
    it("headers are frozen (no mutation surface)", () => {
        const ms = makeMirrorSnapshot(snap, "s");
        expect(Object.isFrozen(ms.headers)).toBe(true);
    });
});
