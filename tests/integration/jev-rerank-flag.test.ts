// tests/integration/jev-rerank-flag.test.ts
//
// Passo 1.4 integration: the REAL `jevRerank` wired into the REAL
// `dispatchSubtasks` through the injected Strategy seam.
//
// Traceability: Plan §6 Passo 1.4 — rerank branch active / inactive.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchSubtasks, type SubagentRunner } from "../../src/rlm/orchestrator.js";
import { jevRerank, clearRerankCache } from "../../src/rlm/jev_rerank.js";
import type { Subtask } from "../../src/repl/subtasks.js";

const mkSub = (id: string): Subtask =>
  ({ id, intent: `intent-${id}`, kind: "branch", mode: "parallel" } as unknown as Subtask);

const runner: SubagentRunner = {
  runSubagent: async (sub) => ({ summary: `summary-${(sub as any).id}` }),
};

describe("Passo 1.4 — POLYREPL_JEV_RERANK end-to-end", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    clearRerankCache();
    saved = {
      POLYREPL_JEV_RERANK: process.env.POLYREPL_JEV_RERANK,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("flag OFF: no handoff is produced and the kernel stays idle", async () => {
    delete process.env.POLYREPL_JEV_RERANK;
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn();

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner, {
      rerank: (summaries) => jevRerank(summaries, { kernel: { execute } }),
    });

    expect(execute).not.toHaveBeenCalled();
    expect(res.trunkHandoff).toBeUndefined();
    expect("archived" in res).toBe(false);
  });

  it("flag ON: the kernel ranking moves the winner to the handoff and archives the loser", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockResolvedValue(JSON.stringify([1]));

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner, {
      rerank: (summaries) => jevRerank(summaries, { kernel: { execute } }),
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(res.trunkHandoff?.summary).toBe("summary-b");
    expect(res.archived?.map((r) => (r.subtask as any).id)).toEqual(["a"]);
  });

  it("flag ON with a dead kernel: dispatch completes with the payload unranked", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockRejectedValue(new Error("kernel dead"));

    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner, {
      rerank: (summaries) => jevRerank(summaries, { kernel: { execute } }),
    });

    expect(res.subagentResults).toHaveLength(2);
    expect(res.trunkHandoff).toBeUndefined();
  });
});
