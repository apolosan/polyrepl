// tests/unit/rlm/orchestrator_jev_rerank.test.ts
//
// Passo 1.4 (F.2 wire-up): `dispatchSubtasks` gains an opt-in rerank branch that
// selects the trunk handoff and archives the loser.
//
// Traceability: RF-162 / RF-165 / RNF-27 / RNF-28, Plan §6 Passo 1.4.

import { describe, expect, it, vi } from "vitest";
import { dispatchSubtasks, type SubagentRunner } from "../../../src/rlm/orchestrator.js";
import type { Subtask } from "../../../src/repl/subtasks.js";

const mkSub = (id: string): Subtask =>
  ({ id, intent: `intent-${id}`, kind: "branch", mode: "parallel" } as unknown as Subtask);

const runner = (label = "ran"): SubagentRunner => ({
  runSubagent: async (sub) => ({ summary: `${label}:${(sub as any).id}` }),
});

const idOf = (r: { subtask: Subtask }) => (r.subtask as any).id;

describe("Passo 1.4 — dispatchSubtasks rerank branch", () => {
  it("without a rerank hook the payload keeps its pre-existing shape", async () => {
    const subs = [mkSub("a"), mkSub("b")];

    const res = await dispatchSubtasks(subs, "/s.json", runner());

    expect(res.trunkHandoff).toBeUndefined();
    expect(res.archived).toBeUndefined();
    expect("trunkHandoff" in res).toBe(false);
    expect("archived" in res).toBe(false);
  });

  it("Jev picks index 1: it becomes the trunk handoff and index 0 is archived", async () => {
    const subs = [mkSub("a"), mkSub("b")];
    const rerank = vi.fn().mockResolvedValue({ winnerIndex: 1, loserIndex: 0, reranked: true });

    const res = await dispatchSubtasks(subs, "/s.json", runner(), { rerank });

    expect(rerank).toHaveBeenCalledWith(["ran:a", "ran:b"]);
    expect(res.trunkHandoff?.summary).toBe("ran:b");
    expect(res.archived?.map(idOf)).toEqual(["a"]);
    // RNF-28: both records remain visible in the dispatch record.
    expect(res.subagentResults.map(idOf)).toEqual(["a", "b"]);
  });

  it("a reranked=false decision leaves the payload untouched", async () => {
    const rerank = vi.fn().mockResolvedValue({ winnerIndex: 0, loserIndex: 1, reranked: false });

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner(), { rerank });

    expect(rerank).toHaveBeenCalledTimes(1);
    expect(res.trunkHandoff).toBeUndefined();
    expect("archived" in res).toBe(false);
  });

  it("RNF-27: a throwing reranker never breaks the dispatch", async () => {
    const rerank = vi.fn().mockRejectedValue(new Error("jev down"));

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner(), { rerank });

    expect(res.subagentResults).toHaveLength(2);
    expect(res.trunkHandoff).toBeUndefined();
  });

  it("an out-of-range winner is rejected rather than silently trusted", async () => {
    for (const bad of [5, -1, 1.5, Number.NaN]) {
      const rerank = vi.fn().mockResolvedValue({ winnerIndex: bad, loserIndex: 0, reranked: true });
      const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner(), { rerank });
      expect(res.trunkHandoff).toBeUndefined();
    }
  });

  it("reranking is skipped when only one result exists (nothing to compare)", async () => {
    const rerank = vi.fn().mockResolvedValue({ winnerIndex: 0, loserIndex: -1, reranked: true });

    const res = await dispatchSubtasks([mkSub("a")], "/s.json", runner(), { rerank });

    expect(rerank).not.toHaveBeenCalled();
    expect(res.trunkHandoff).toBeUndefined();
  });

  it("a winner with loserIndex=-1 yields a handoff and an empty archive", async () => {
    const rerank = vi.fn().mockResolvedValue({ winnerIndex: 0, loserIndex: -1, reranked: true });

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner(), { rerank });

    expect(res.trunkHandoff?.summary).toBe("ran:a");
    expect(res.archived).toEqual([]);
  });
});
