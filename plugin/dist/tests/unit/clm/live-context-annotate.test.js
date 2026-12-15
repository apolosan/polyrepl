// tests/unit/clm/live-context-annotate.test.ts
// RF-CLM-020: live_context_annotate tool. Creates and lists annotations on blocks.
import { beforeEach, describe, expect, it } from "vitest";
import { liveContextAnnotateTool } from "../../../src/clm/live-context-annotate.js";
import { _resetAnnotationsForTests } from "../../../src/clm/annotation-store.js";
describe("live-context-annotate (RF-CLM-020)", () => {
    beforeEach(() => _resetAnnotationsForTests());
    it("RF-CLM-020: creates an annotation with create action", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "pin", title: "anchor", body: "keep this",
        });
        expect(r.details?.created).toBe(true);
        const parsed = JSON.parse(r.content[0]?.text ?? "{}");
        expect(parsed.id).toBeDefined();
        expect(parsed.type).toBe("pin");
    });
    it("RF-CLM-020: list action returns annotations for the session", async () => {
        process.env.POLYREPL_CLM = "on";
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "pin", title: "a1", body: "x",
        });
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-1", type: "continuity", title: "a2", body: "y",
        });
        const r = await liveContextAnnotateTool.execute("c1", { action: "list" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(2);
    });
    it("RF-CLM-020: list with type filter returns only matching type", async () => {
        process.env.POLYREPL_CLM = "on";
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "pin", title: "p1", body: "x",
        });
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-1", type: "continuity", title: "c1", body: "y",
        });
        const r = await liveContextAnnotateTool.execute("c1", { action: "list", type: "pin" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(1);
        expect(parsed[0].type).toBe("pin");
    });
    it("RF-CLM-020: list with block_id filter returns only matching block", async () => {
        process.env.POLYREPL_CLM = "on";
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "pin", title: "a", body: "x",
        });
        await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-1", type: "pin", title: "b", body: "y",
        });
        const r = await liveContextAnnotateTool.execute("c1", { action: "list", block_id: "b-0" });
        const parsed = JSON.parse(r.content[0]?.text ?? "[]");
        expect(parsed.length).toBe(1);
        expect(parsed[0].blockId).toBe("b-0");
    });
    it("RF-CLM-020: is no-op when CLM is off", async () => {
        const prev = process.env.POLYREPL_CLM;
        process.env.POLYREPL_CLM = "off";
        try {
            const r = await liveContextAnnotateTool.execute("c1", { action: "list" });
            expect(r.content[0]?.text).toMatch(/off|disabled/i);
        }
        finally {
            if (prev !== undefined)
                process.env.POLYREPL_CLM = prev;
            else
                delete process.env.POLYREPL_CLM;
        }
    });
    it("RF-CLM-020: create requires block_id, type, title (validation)", async () => {
        process.env.POLYREPL_CLM = "on";
        await expect(liveContextAnnotateTool.execute("c1", { action: "create", type: "pin", title: "x", body: "y" })).rejects.toThrow(/block_id/i);
    });
    it("RF-CLM-020: create rejects invalid type", async () => {
        process.env.POLYREPL_CLM = "on";
        await expect(liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "bogus", title: "x", body: "y",
        })).rejects.toThrow(/type/i);
    });
    it("RF-CLM-020: resolve action marks the annotation as resolved", async () => {
        process.env.POLYREPL_CLM = "on";
        const created = await liveContextAnnotateTool.execute("c1", {
            action: "create", block_id: "b-0", type: "pin", title: "x", body: "y",
        });
        const id = JSON.parse(created.content[0]?.text ?? "{}").id;
        const r = await liveContextAnnotateTool.execute("c1", { action: "resolve", id });
        expect(r.details?.resolved).toBe(true);
    });
});
