// tests/unit/clm/live-context-recall.test.ts
// RF-CLM-021: live_context_recall tool. Retrieves annotations by id or filter.
import { beforeEach, describe, expect, it } from "vitest";
import { liveContextRecallTool } from "../../../src/clm/live-context-recall.js";
import { addAnnotation, _resetAnnotationsForTests } from "../../../src/clm/annotation-store.js";
function mkA(overrides = {}) {
    return {
        id: "a-" + Math.random().toString(36).slice(2, 8),
        sessionId: "s1",
        blockId: "b-0",
        type: "pin",
        title: "x",
        body: "y",
        createdAt: 0,
        ...overrides,
    };
}
describe("live-context-recall (RF-CLM-021)", () => {
    beforeEach(() => {
        _resetAnnotationsForTests();
        process.env.POLYREPL_SESSION_ID = "s1";
    });
    it("RF-CLM-021: get action returns the annotation by id", async () => {
        process.env.POLYREPL_CLM = "on";
        addAnnotation(mkA({ id: "r1", body: "exact content" }));
        const r = await liveContextRecallTool.execute("c1", { action: "get", id: "r1" });
        const parsed = JSON.parse(r.content[0]?.text ?? "null");
        expect(parsed.id).toBe("r1");
        expect(parsed.body).toBe("exact content");
    });
    it("RF-CLM-021: get returns null for unknown id", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextRecallTool.execute("c1", { action: "get", id: "missing" });
        expect(r.content[0]?.text).toBe("null");
    });
    it("RF-CLM-021: list returns all annotations for the session", async () => {
        process.env.POLYREPL_CLM = "on";
        addAnnotation(mkA({ id: "a1" }));
        addAnnotation(mkA({ id: "a2" }));
        const r = await liveContextRecallTool.execute("c1", { action: "list" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(2);
    });
    it("RF-CLM-021: list filters by block_id", async () => {
        process.env.POLYREPL_CLM = "on";
        addAnnotation(mkA({ id: "a1", blockId: "b-0" }));
        addAnnotation(mkA({ id: "a2", blockId: "b-1" }));
        const r = await liveContextRecallTool.execute("c1", { action: "list", block_id: "b-0" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(1);
        expect(parsed[0].blockId).toBe("b-0");
    });
    it("RF-CLM-021: list filters by type", async () => {
        process.env.POLYREPL_CLM = "on";
        addAnnotation(mkA({ id: "p1", type: "pin" }));
        addAnnotation(mkA({ id: "c1", type: "continuity" }));
        const r = await liveContextRecallTool.execute("c1", { action: "list", type: "pin" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(1);
        expect(parsed[0].type).toBe("pin");
    });
    it("RF-CLM-021: is no-op when CLM is off", async () => {
        const prev = process.env.POLYREPL_CLM;
        process.env.POLYREPL_CLM = "off";
        try {
            const r = await liveContextRecallTool.execute("c1", { action: "list" });
            expect(r.content[0]?.text).toMatch(/off|disabled/i);
        }
        finally {
            if (prev !== undefined)
                process.env.POLYREPL_CLM = prev;
            else
                delete process.env.POLYREPL_CLM;
        }
    });
});
