// tests/unit/clm/live-context-tool.test.ts
// Passo 8 in proposal: live_context tool exposes 'headers' / 'read' / 'edit' / 'add' / 'remove'.
// Buffer caps at 100 ops/turn (F-03). Body must pass validateBodySafety (F-02).
// Tool is no-op when POLYREPL_CLM is OFF.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assumePiClmAbsent, cleanupPiClmAbsent } from "../../helpers/clm-absent.js";
import { liveContextTool } from '../../../src/clm/live-context-tool.js';
import { _resetClmSessionForTests, _setClmSnapshotForTests, getClmSnapshotForSession, flushClmEdits } from '../../../src/clm/live-context-tool.js';
describe("clm/live-context-tool (Passo 8, F-02, F-03, D5)", () => {
    let mock;
    beforeEach(() => {
        // RF-CLMP-D2: polyrepl's own CLM is only active on a pi WITHOUT pi-clm.
        assumePiClmAbsent();
        mock = createMockMirror();
        process.env.POLYREPL_SESSION_ID = 'test-session';
        _resetClmSessionForTests('test-session');
        _setClmSnapshotForTests('test-session', {
            version: 1, revision: 1, baselineDigest: 'd', documentId: 'd', stableDocument: true,
            text: '', messages: [],
            blocks: [{ index: 0, id: 'b-0', role: 'user', protected: false, header: '[0]', body: 'x', source: { role: 'user', content: 'x' } }],
        });
    });
    afterEach(() => cleanupPiClmAbsent());
    it("returns 'POLYREPL_CLM is off' when disabled", async () => {
        const prev = process.env.POLYREPL_CLM;
        process.env.POLYREPL_CLM = "off"; // explicit opt-out (user instruction 2026-10: default is now ON)
        try {
            const r = await liveContextTool.execute("c1", { op: "headers" });
            expect(r.content[0]?.text).toMatch(/POLYREPL_CLM is off/);
        }
        finally {
            if (prev !== undefined)
                process.env.POLYREPL_CLM = prev;
            else
                delete process.env.POLYREPL_CLM;
        }
    });
    it("'headers' returns JSON list of block headers", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextTool.execute("c1", { op: "headers" });
        const parsed = JSON.parse(r.content[0]?.text ?? "null");
        expect(Array.isArray(parsed)).toBe(true);
        expect(parsed[0]).toHaveProperty("id");
    });
    it("'edit' queues the operation with pending:true (applied at turn_end)", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextTool.execute("c1", { op: "edit", block_id: "b-0", body: "new body" });
        expect(r.details?.pending).toBe(true);
    });
    it("turn_end applies buffered edits to the actual message projection and awaits mirror persistence", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextTool.execute("edit", { op: "edit", block_id: "b-0", body: "changed body" });
        expect(r.details?.pending).toBe(true);
        let persisted = "";
        const flushed = await flushClmEdits("test-session", { write: async (text) => { persisted = text; } });
        expect(flushed?.applied).toBe(1);
        expect(flushed?.snapshot.messages[0]?.content).toBe("changed body");
        expect(persisted).toContain("changed body");
        expect(getClmSnapshotForSession("test-session")?.messages[0]?.content).toBe("changed body");
    });
    it("turn_end applies add/remove operations and preserves the protected boundary blocks", async () => {
        process.env.POLYREPL_CLM = "on";
        _setClmSnapshotForTests("test-session", {
            version: 1, revision: 1, baselineDigest: "d", documentId: "doc:test:1", stableDocument: true,
            text: "", messages: [
                { role: "user", content: "first" },
                { role: "assistant", content: "middle" },
                { role: "assistant", content: "last" },
            ],
            blocks: [
                { index: 0, id: "first", role: "user", protected: true, header: "[0]", body: "first", source: { role: "user", content: "first" } },
                { index: 1, id: "middle", role: "assistant", protected: false, header: "[1]", body: "middle", source: { role: "assistant", content: "middle" } },
                { index: 2, id: "last", role: "assistant", protected: true, header: "[2]", body: "last", source: { role: "assistant", content: "last" } },
            ],
        });
        await liveContextTool.execute("add", { op: "add", new_id: "note-added", role: "note", body: "new note" });
        await liveContextTool.execute("remove", { op: "remove", block_id: "middle" });
        const flushed = await flushClmEdits("test-session");
        expect(flushed?.applied).toBe(2);
        expect(flushed?.snapshot.messages.map((message) => message.content)).toEqual(["first", "new note", "last"]);
        expect(flushed?.snapshot.blocks[0]?.protected).toBe(true);
        expect(flushed?.snapshot.blocks[2]?.protected).toBe(true);
    });
    it("'edit' with too-large body is rejected explicitly (F-02 + F-12)", async () => {
        process.env.POLYREPL_CLM = "on";
        const huge = "a".repeat(50 * 1024 + 1);
        await expect(liveContextTool.execute("c1", { op: "edit", block_id: "b-0", body: huge }))
            .rejects.toThrow(/size|bytes|50/i);
    });
    it("'edit' with injection fence is rejected (F-02)", async () => {
        process.env.POLYREPL_CLM = "on";
        await expect(liveContextTool.execute("c1", { op: "edit", block_id: "b-0", body: "\`\`\`<INSTR>x\`\`\`" }))
            .rejects.toThrow(/fence|injection/i);
    });
    it("'add' validates new_id pattern (^[a-zA-Z0-9_-]+$)", async () => {
        process.env.POLYREPL_CLM = "on";
        await expect(liveContextTool.execute("c1", { op: "add", new_id: "new-bad!", role: "note", body: "x" }))
            .rejects.toThrow();
    });
    it("'remove' accepts a known block_id and queues the deletion", async () => {
        process.env.POLYREPL_CLM = "on";
        const r = await liveContextTool.execute("c1", { op: "remove", block_id: "b-0" });
        expect(r.details?.pending).toBe(true);
    });
    it("rejects a duplicate pending remove and later edits to that removed block", async () => {
        process.env.POLYREPL_CLM = "on";
        // Use the non-protected fixture block in the test setup.
        await liveContextTool.execute("c1", { op: "remove", block_id: "b-0" });
        await expect(liveContextTool.execute("c2", { op: "remove", block_id: "b-0" }))
            .rejects.toThrow(/already queued for removal/i);
        await expect(liveContextTool.execute("c3", { op: "edit", block_id: "b-0", body: "after removal" }))
            .rejects.toThrow(/already queued for removal/i);
    });
    it("exceeding the per-turn cap returns explicit refusal (F-03)", async () => {
        process.env.POLYREPL_CLM = "on";
        for (let i = 0; i < 100; i++) {
            await liveContextTool.execute("c" + i, { op: "add", new_id: "new-" + i, role: "note", body: "x" });
        }
        await expect(liveContextTool.execute("cOver", { op: "add", new_id: "new-over", role: "note", body: "x" }))
            .rejects.toThrow(/limit|100|ops|turn/i);
    });
});
function createMockMirror() {
    // Minimal stub: real tests use integration. Here we only assert the tool's
    // surface contract (no business logic).
    return {};
}
