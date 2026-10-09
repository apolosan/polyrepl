// tests/unit/clm/live-context-tool.test.ts
// Passo 8 in proposal: live_context tool exposes 'headers' / 'read' / 'edit' / 'add' / 'remove'.
// Buffer caps at 100 ops/turn (F-03). Body must pass validateBodySafety (F-02).
// Tool is no-op when POLYREPL_CLM is OFF.
import { beforeEach, describe, expect, it } from "vitest";
import { liveContextTool } from '../../../src/clm/live-context-tool.js';
import type { MockMirror } from '../../../src/clm/test-types.js';

import { _resetClmSessionForTests, _setClmSnapshotForTests } from '../../../src/clm/live-context-tool.js';

describe("clm/live-context-tool (Passo 8, F-02, F-03, D5)", () => {
  let mock: MockMirror;
  beforeEach(() => {
    mock = createMockMirror();
    process.env.POLYREPL_SESSION_ID = 'test-session';
    _resetClmSessionForTests('test-session');
    _setClmSnapshotForTests('test-session', {
      version: 1, revision: 1, baselineDigest: 'd', documentId: 'd', stableDocument: true,
      text: '', messages: [],
      blocks: [{ index: 0, id: 'b-0', role: 'user', protected: false, header: '[0]', body: 'x', source: { role: 'user', content: 'x' } }],
    });
  });

  it("returns 'POLYREPL_CLM is off' when disabled", async () => {
    const prev = process.env.POLYREPL_CLM;
    process.env.POLYREPL_CLM = "off"; // explicit opt-out (user instruction 2026-10: default is now ON)
    try {
      const r = await liveContextTool.execute("c1", { op: "headers" });
      expect(r.content[0]?.text).toMatch(/POLYREPL_CLM is off/);
    } finally { if (prev !== undefined) process.env.POLYREPL_CLM = prev; else delete process.env.POLYREPL_CLM; }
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

  it("exceeding the per-turn cap returns explicit refusal (F-03)", async () => {
    process.env.POLYREPL_CLM = "on";
    for (let i = 0; i < 100; i++) {
      await liveContextTool.execute("c" + i, { op: "remove", block_id: "b-" + i });
    }
    await expect(liveContextTool.execute("cOver", { op: "remove", block_id: "b-over" }))
      .rejects.toThrow(/limit|100|ops|turn/i);
  });
});

function createMockMirror(): MockMirror {
  // Minimal stub: real tests use integration. Here we only assert the tool's
  // surface contract (no business logic).
  return {} as MockMirror;
}
