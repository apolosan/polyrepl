// tests/unit/clm/annotation-commands.test.ts
// RF-CLM-033 (extended): /polyrepl clm annotations <action> command surface.
import { beforeEach, describe, expect, it } from "vitest";
import { runAnnotationsCommand, ANNOTATIONS_HELP, } from "../../../src/clm/annotation-commands.js";
import { _resetAnnotationsForTests, addAnnotation, } from "../../../src/clm/annotation-store.js";
function mkA(overrides = {}) {
    return {
        id: "a-" + Math.random().toString(36).slice(2, 8),
        sessionId: "default-cli",
        blockId: "b-0",
        type: "pin",
        title: "x",
        body: "y",
        createdAt: 0,
        ...overrides,
    };
}
describe("annotation-commands (RF-CLM-033)", () => {
    beforeEach(() => {
        _resetAnnotationsForTests();
        process.env.POLYREPL_SESSION_ID = "default-cli";
    });
    describe("runAnnotationsCommand", () => {
        it("RF-CLM-033: list action returns JSON array of annotations", () => {
            addAnnotation(mkA({ id: "a1" }));
            addAnnotation(mkA({ id: "a2" }));
            const r = runAnnotationsCommand("list");
            expect(r.ok).toBe(true);
            const parsed = JSON.parse(r.text);
            expect(parsed.length).toBe(2);
        });
        it("RF-CLM-033: create action adds a new annotation", () => {
            const r = runAnnotationsCommand("create --block b-0 --type pin --title anchor --body keep");
            expect(r.ok).toBe(true);
            expect(r.text).toMatch(/created/);
        });
        it("RF-CLM-033: resolve action marks an annotation as resolved", () => {
            addAnnotation(mkA({ id: "r1" }));
            const r = runAnnotationsCommand("resolve --id r1");
            expect(r.ok).toBe(true);
            expect(r.text).toMatch(/resolved/);
        });
        it("RF-CLM-033: archive action marks an annotation as archived", () => {
            addAnnotation(mkA({ id: "ar1" }));
            const r = runAnnotationsCommand("archive --id ar1");
            expect(r.ok).toBe(true);
            expect(r.text).toMatch(/archived/);
        });
        it("RF-CLM-033: show <id> returns the annotation details", () => {
            addAnnotation(mkA({ id: "s1", body: "exact body" }));
            const r = runAnnotationsCommand("show s1");
            expect(r.ok).toBe(true);
            const parsed = JSON.parse(r.text);
            expect(parsed.id).toBe("s1");
            expect(parsed.body).toBe("exact body");
        });
        it("RF-CLM-033: clear action removes all annotations for the session", () => {
            addAnnotation(mkA({ id: "c1" }));
            addAnnotation(mkA({ id: "c2" }));
            const r = runAnnotationsCommand("clear");
            expect(r.ok).toBe(true);
            expect(r.text).toMatch(/removed 2/);
        });
        it("RF-CLM-033: unknown action returns ok=false with usage", () => {
            const r = runAnnotationsCommand("bogus");
            expect(r.ok).toBe(false);
            expect(r.text).toContain("usage:");
        });
        it("RF-CLM-033: create with missing --block returns ok=false", () => {
            const r = runAnnotationsCommand("create --type pin --title x");
            expect(r.ok).toBe(false);
            expect(r.text).toMatch(/--block|block_id/i);
        });
        it("RF-CLM-033: resolve --id with unknown id returns ok=false", () => {
            const r = runAnnotationsCommand("resolve --id missing");
            expect(r.ok).toBe(false);
            expect(r.text).toMatch(/not found|missing/i);
        });
        it("RF-CLM-033: empty args returns the help text", () => {
            const r = runAnnotationsCommand("");
            expect(r.ok).toBe(true);
            expect(r.text).toBe(ANNOTATIONS_HELP);
        });
    });
    describe("ANNOTATIONS_HELP", () => {
        it("RF-CLM-033: ANNOTATIONS_HELP lists the available actions", () => {
            expect(ANNOTATIONS_HELP).toMatch(/list/);
            expect(ANNOTATIONS_HELP).toMatch(/create/);
            expect(ANNOTATIONS_HELP).toMatch(/resolve/);
            expect(ANNOTATIONS_HELP).toMatch(/archive/);
            expect(ANNOTATIONS_HELP).toMatch(/clear/);
            expect(ANNOTATIONS_HELP).toMatch(/show/);
        });
    });
});
