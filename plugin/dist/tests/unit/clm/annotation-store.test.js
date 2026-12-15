// tests/unit/clm/annotation-store.test.ts
// RF-CLM-033 (partial): minimal in-memory annotation store. Commit 5 extends
// with file persistence, command surface, and reconciliation.
import { beforeEach, describe, expect, it } from "vitest";
import { addAnnotation, getAnnotation, listAnnotations, listAnnotationsByBlock, listAnnotationsByType, resolveAnnotation, _resetAnnotationsForTests, } from "../../../src/clm/annotation-store.js";
function mkA(overrides = {}) {
    return {
        id: "a-" + Math.random().toString(36).slice(2, 8),
        sessionId: "s1",
        blockId: "b-0",
        type: "pin",
        title: "test",
        body: "annotation body",
        createdAt: 0,
        ...overrides,
    };
}
describe("annotation-store (RF-CLM-033 minimal)", () => {
    beforeEach(() => _resetAnnotationsForTests());
    it("addAnnotation returns the stored annotation with an id", () => {
        const a = addAnnotation(mkA({ id: "x1" }));
        expect(a.id).toBe("x1");
        expect(getAnnotation("x1")).toBeDefined();
    });
    it("getAnnotation returns undefined for unknown id", () => {
        expect(getAnnotation("missing")).toBeUndefined();
    });
    it("listAnnotations returns all annotations for a session", () => {
        addAnnotation(mkA({ id: "a1", sessionId: "s1" }));
        addAnnotation(mkA({ id: "a2", sessionId: "s1" }));
        addAnnotation(mkA({ id: "a3", sessionId: "s2" }));
        const s1 = listAnnotations("s1");
        expect(s1.length).toBe(2);
        expect(s1.map((a) => a.id).sort()).toEqual(["a1", "a2"]);
    });
    it("listAnnotationsByBlock returns only annotations for that block", () => {
        addAnnotation(mkA({ id: "a1", blockId: "b-0" }));
        addAnnotation(mkA({ id: "a2", blockId: "b-1" }));
        addAnnotation(mkA({ id: "a3", blockId: "b-0" }));
        const out = listAnnotationsByBlock("s1", "b-0");
        expect(out.length).toBe(2);
        expect(out.map((a) => a.id).sort()).toEqual(["a1", "a3"]);
    });
    it("listAnnotationsByType returns only annotations of that type", () => {
        addAnnotation(mkA({ id: "p1", type: "pin" }));
        addAnnotation(mkA({ id: "c1", type: "continuity" }));
        addAnnotation(mkA({ id: "p2", type: "pin" }));
        const out = listAnnotationsByType("s1", "pin");
        expect(out.length).toBe(2);
        expect(out.every((a) => a.type === "pin")).toBe(true);
    });
    it("resolveAnnotation marks the annotation as resolved", () => {
        addAnnotation(mkA({ id: "r1" }));
        const ok = resolveAnnotation("r1");
        expect(ok).toBe(true);
        const a = getAnnotation("r1");
        expect(a?.resolved).toBe(true);
    });
    it("resolveAnnotation returns false for unknown id", () => {
        expect(resolveAnnotation("missing")).toBe(false);
    });
    it("listAnnotations excludes resolved by default", () => {
        addAnnotation(mkA({ id: "a1" }));
        addAnnotation(mkA({ id: "a2" }));
        resolveAnnotation("a1");
        const out = listAnnotations("s1");
        expect(out.length).toBe(1);
        expect(out[0]?.id).toBe("a2");
    });
    it("listAnnotations with includeResolved=true returns all", () => {
        addAnnotation(mkA({ id: "a1" }));
        resolveAnnotation("a1");
        const out = listAnnotations("s1", { includeResolved: true });
        expect(out.length).toBe(1);
    });
    it("separate sessions have separate annotations", () => {
        addAnnotation(mkA({ id: "x", sessionId: "s1" }));
        addAnnotation(mkA({ id: "y", sessionId: "s2" }));
        expect(listAnnotations("s1").length).toBe(1);
        expect(listAnnotations("s2").length).toBe(1);
    });
    it("rejects invalid annotation type", () => {
        expect(() => addAnnotation(mkA({ type: "bogus" }))).toThrow(/type/i);
    });
});
