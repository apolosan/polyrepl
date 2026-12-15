// tests/unit/clm/annotation-store-persistence.test.ts
// RF-CLM-033 (extended): file persistence for annotations.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addAnnotation, archiveAnnotation, clearAnnotations, getAnnotation, listAnnotations, loadAnnotations, persistAnnotations, _resetAnnotationsForTests, } from "../../../src/clm/annotation-store.js";
function mkA(overrides = {}) {
    return {
        id: "a-" + Math.random().toString(36).slice(2, 8),
        sessionId: "s1",
        blockId: "b-0",
        type: "pin",
        title: "x",
        body: "y",
        createdAt: Date.now(),
        ...overrides,
    };
}
describe("annotation-store persistence (RF-CLM-033)", () => {
    let tmpDir;
    beforeEach(() => {
        _resetAnnotationsForTests();
        tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-anno-"));
    });
    afterEach(() => {
        rmSync(tmpDir, { recursive: true, force: true });
    });
    it("RF-CLM-033: persistAnnotations writes JSON to <baseDir>/annotations/<sessionId>.json", () => {
        addAnnotation(mkA({ id: "p1", title: "first" }));
        const path = persistAnnotations("s1", tmpDir);
        expect(path).toContain("annotations/s1.json");
        const raw = readFileSync(path, "utf8");
        const parsed = JSON.parse(raw);
        expect(parsed.length).toBe(1);
        expect(parsed[0].id).toBe("p1");
    });
    it("RF-CLM-033: loadAnnotations returns the stored list from disk", () => {
        addAnnotation(mkA({ id: "l1" }));
        addAnnotation(mkA({ id: "l2" }));
        persistAnnotations("s1", tmpDir);
        const loaded = loadAnnotations("s1", tmpDir);
        expect(loaded.length).toBe(2);
        expect(loaded.map((a) => a.id).sort()).toEqual(["l1", "l2"]);
    });
    it("RF-CLM-033: persist then load roundtrip preserves all fields", () => {
        const original = mkA({ id: "rt1", type: "continuity", title: "thread", body: "follow this" });
        addAnnotation(original);
        persistAnnotations("s1", tmpDir);
        const loaded = loadAnnotations("s1", tmpDir);
        expect(loaded[0]).toMatchObject({
            id: "rt1", type: "continuity", title: "thread", body: "follow this",
        });
    });
    it("RF-CLM-033: loadAnnotations returns empty array when file doesn't exist", () => {
        const loaded = loadAnnotations("never-saved", tmpDir);
        expect(loaded).toEqual([]);
    });
    it("RF-CLM-033: clearAnnotations removes all for the session, returns count", () => {
        addAnnotation(mkA({ id: "c1" }));
        addAnnotation(mkA({ id: "c2" }));
        addAnnotation(mkA({ id: "c3", sessionId: "s2" }));
        const n = clearAnnotations("s1");
        expect(n).toBe(2);
        expect(listAnnotations("s1").length).toBe(0);
        expect(listAnnotations("s2").length).toBe(1);
    });
    it("RF-CLM-033: archiveAnnotation marks the annotation as archived (distinct from resolved)", () => {
        addAnnotation(mkA({ id: "ar1" }));
        const ok = archiveAnnotation("ar1");
        expect(ok).toBe(true);
        const a = getAnnotation("ar1");
        expect(a?.archived).toBe(true);
        expect(a?.resolved).toBeUndefined();
    });
    it("RF-CLM-033: archiveAnnotation returns false for unknown id", () => {
        expect(archiveAnnotation("missing")).toBe(false);
    });
    it("RF-CLM-033: listAnnotations with includeArchived=true returns archived items too", () => {
        addAnnotation(mkA({ id: "x" }));
        archiveAnnotation("x");
        expect(listAnnotations("s1").length).toBe(0);
        expect(listAnnotations("s1", { includeArchived: true }).length).toBe(1);
    });
    it("RF-CLM-033: loadAnnotations parses without crashing on an empty file", () => {
        const f = join(tmpDir, "annotations", "s1.json");
        mkdirSync(join(tmpDir, "annotations"), { recursive: true });
        writeFileSync(f, "");
        const loaded = loadAnnotations("s1", tmpDir);
        expect(loaded).toEqual([]);
    });
});
