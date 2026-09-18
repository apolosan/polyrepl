// tests/integration/jev-pre-router-flag.test.ts
//
// Passo 1.2 integration: the REAL `jevPreRouter` (env-gated) wired into the REAL
// `dispatchSubtasks` through the injected Strategy seam.
//
// Traceability: F.1 plan §Passo 1.2 — "env=off -> comportamento inalterado;
// env=on -> top-2 + skip 3..N".

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchSubtasks, SPECULATIVE_FANOUT, type SubagentRunner } from "../../src/rlm/orchestrator.js";
import { jevPreRouter } from "../../src/rlm/jev_pre_router.js";
import type { Subtask } from "../../src/repl/subtasks.js";

const mkSub = (id: string): Subtask =>
  ({ id, intent: `intent-${id}`, kind: "branch", mode: "parallel" } as unknown as Subtask);

const runner: SubagentRunner = {
  runSubagent: async (sub) => ({ summary: `ran-${(sub as any).id}` }),
};

describe("Passo 1.2 — POLYREPL_JEV_FANOUT end-to-end", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = { POLYREPL_JEV_FANOUT: process.env.POLYREPL_JEV_FANOUT, TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("flag OFF: kernel is never touched and input order is dispatched", async () => {
    delete process.env.POLYREPL_JEV_FANOUT;
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn();

    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];
    const res = await dispatchSubtasks(subs, "/s.json", runner, {
      strategy: SPECULATIVE_FANOUT,
      preRouter: (candidates) => jevPreRouter([...candidates], 2, { kernel: { execute } }),
    });

    expect(execute).not.toHaveBeenCalled();
    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["c"]);
  });

  it("flag ON: kernel ranking decides the top-2 and the remainder is reported", async () => {
    process.env.POLYREPL_JEV_FANOUT = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];
    // Index protocol: positions into the candidate array ([2] -> "c", [1] -> "b").
    const execute = vi.fn().mockResolvedValue(JSON.stringify([2, 1]));
    const skipped: string[] = [];

    const res = await dispatchSubtasks(subs, "/s.json", runner, {
      strategy: SPECULATIVE_FANOUT,
      preRouter: (candidates) => jevPreRouter([...candidates], 2, { kernel: { execute } }),
      onSkipped: (sk, reason) => skipped.push(`${reason}:${sk.map((s) => (s as any).id).join(",")}`),
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(res.subagentResults.map((r) => (r.subtask as any).id).sort()).toEqual(["b", "c"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["a"]);
    expect(skipped).toEqual(["sub_llm_skipped:a"]);
  });

  it("flag ON but kernel explodes: dispatch still completes in input order", async () => {
    process.env.POLYREPL_JEV_FANOUT = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const execute = vi.fn().mockRejectedValue(new Error("kernel dead"));
    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];

    const res = await dispatchSubtasks(subs, "/s.json", runner, {
      strategy: SPECULATIVE_FANOUT,
      preRouter: (candidates) => jevPreRouter([...candidates], 2, { kernel: { execute } }),
    });

    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["c"]);
  });
});
