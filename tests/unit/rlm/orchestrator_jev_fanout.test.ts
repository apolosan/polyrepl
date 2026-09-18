// tests/unit/rlm/orchestrator_jev_fanout.test.ts
//
// Passo 1.2 (F.1 wire-up): `dispatchSubtasks` gains an opt-in speculative
// fan-out branch driven by an injected pre-router (Strategy seam).
//
// Traceability: RF-162 (2-subagent cap), RNF-27 (never throws), F.1 plan §Passo 1.2.

import { describe, expect, it, vi } from "vitest";
import {
  dispatchSubtasks,
  SPECULATIVE_FANOUT,
  type SubagentRunner,
} from "../../../src/rlm/orchestrator.js";
import type { Subtask } from "../../../src/repl/subtasks.js";

const mkSub = (id: string, mode: "parallel" | "sequential" = "parallel"): Subtask =>
  ({ id, intent: `intent-${id}`, kind: "branch", mode } as unknown as Subtask);

const runner = (): SubagentRunner => ({
  runSubagent: async (sub) => ({ summary: `ran-${(sub as any).id}` }),
});

describe("Passo 1.2 — dispatchSubtasks speculative fan-out", () => {
  it("default strategy: pre-router is never consulted (regression guard)", async () => {
    const preRouter = vi.fn(async (c: readonly Subtask[]) => [...c].reverse());
    const subs = [mkSub("a"), mkSub("b"), mkSub("c"), mkSub("d")];

    const res = await dispatchSubtasks(subs, "/s.json", runner(), { preRouter });

    expect(preRouter).not.toHaveBeenCalled();
    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["c", "d"]);
  });

  it("SPECULATIVE_FANOUT: top-ranked become active, non-selected reported as sub_llm_skipped", async () => {
    const skippedSeen: string[][] = [];
    const reasons: string[] = [];
    const preRouter = async (c: readonly Subtask[]) =>
      [c[3], c[2]] as readonly Subtask[]; // preference: d, then c
    const subs = [mkSub("a"), mkSub("b"), mkSub("c"), mkSub("d")];

    const res = await dispatchSubtasks(subs, "/s.json", runner(), {
      strategy: SPECULATIVE_FANOUT,
      preRouter,
      onSkipped: (skipped, reason) => {
        skippedSeen.push(skipped.map((s) => (s as any).id));
        reasons.push(reason);
      },
    });

    // Input order is preserved in the result record (RNF-28) but only the
    // ranked top-2 actually ran.
    expect(res.subagentResults.map((r) => (r.subtask as any).id).sort()).toEqual(["c", "d"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["a", "b"]);
    expect(skippedSeen).toEqual([["a", "b"]]);
    expect(reasons).toEqual(["sub_llm_skipped"]);
  });

  it("RNF-27: a throwing pre-router falls back to input order and never propagates", async () => {
    const preRouter = async () => {
      throw new Error("jev down");
    };
    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];

    const res = await dispatchSubtasks(subs, "/s.json", runner(), {
      strategy: SPECULATIVE_FANOUT,
      preRouter,
    });

    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["c"]);
  });

  it("a malformed ranking (unknown/duplicate/empty) is ignored — input order survives", async () => {
    const stranger = mkSub("zzz");
    const preRouter = async () => [stranger, stranger] as readonly Subtask[];
    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];

    const res = await dispatchSubtasks(subs, "/s.json", runner(), {
      strategy: SPECULATIVE_FANOUT,
      preRouter,
    });

    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
    expect(res.queued.map((s) => (s as any).id)).toEqual(["c"]);
  });

  it("a throwing telemetry sink does not break dispatch", async () => {
    const preRouter = async (c: readonly Subtask[]) => [c[2], c[1], c[0]] as readonly Subtask[];
    const subs = [mkSub("a"), mkSub("b"), mkSub("c")];

    const res = await dispatchSubtasks(subs, "/s.json", runner(), {
      strategy: SPECULATIVE_FANOUT,
      preRouter,
      onSkipped: () => {
        throw new Error("journal exploded");
      },
    });

    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["b", "c"]);
  });

  it("ranking is skipped when the candidate set fits the concurrency cap", async () => {
    const preRouter = vi.fn(async (c: readonly Subtask[]) => [...c].reverse());
    const res = await dispatchSubtasks([mkSub("a"), mkSub("b")], "/s.json", runner(), {
      strategy: SPECULATIVE_FANOUT,
      preRouter,
    });

    expect(preRouter).not.toHaveBeenCalled();
    expect(res.subagentResults.map((r) => (r.subtask as any).id)).toEqual(["a", "b"]);
  });
});
