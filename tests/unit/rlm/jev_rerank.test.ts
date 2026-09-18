// tests/unit/rlm/jev_rerank.test.ts
//
// Passo 1.3 — F.2 subagent result reranking.
// Traceability: Plan §6 Passo 1.3 + §11.2 (inputs/outputs/cache/failure mode).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  jevRerank,
  rerankJournalRecord,
  clearRerankCache,
} from "../../../src/rlm/jev_rerank.js";

const SUMMARIES = ["subagent A refactored the parser", "subagent B fixed the timeout"];

describe("Passo 1.3 — jevRerank", () => {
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

  it("kill switch off: input order wins and the kernel is never called", async () => {
    delete process.env.POLYREPL_JEV_RERANK;
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn();

    const out = await jevRerank(SUMMARIES, { kernel: { execute } });

    expect(out).toEqual({ winnerIndex: 0, loserIndex: 1, reranked: false, reason: "flag_off" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("flag on: Jev's top-1 becomes the winner and the loser is archived", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockResolvedValue(JSON.stringify([1]));

    const out = await jevRerank(SUMMARIES, { kernel: { execute } });

    expect(execute).toHaveBeenCalledTimes(1);
    const snippet = execute.mock.calls[0]?.[0] as string;
    expect(snippet).toContain("from helpers import jev_ranker");
    expect(snippet).toContain("top_n=1");
    expect(out).toEqual({ winnerIndex: 1, loserIndex: 0, reranked: true, reason: "jev_decided" });
  });

  it("flag on with three summaries: only the winner and the archived loser are decided", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockResolvedValue(JSON.stringify([2]));

    const out = await jevRerank(["a", "b", "c"], { kernel: { execute } });

    expect(out.winnerIndex).toBe(2);
    expect(out.loserIndex).toBe(0);
    expect(out.reranked).toBe(true);
  });

  it("fail-open: a dead kernel degrades to input order without throwing", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockRejectedValue(new Error("kernel dead"));

    const out = await jevRerank(SUMMARIES, { kernel: { execute } });

    expect(out).toEqual({ winnerIndex: 0, loserIndex: 1, reranked: false, reason: "fallback" });
  });

  it("malformed ranking payloads are rejected (garbage / out-of-range)", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    for (const payload of ["not-json", JSON.stringify([]), JSON.stringify([7]), JSON.stringify(["0"])]) {
      clearRerankCache();
      const execute = vi.fn().mockResolvedValue(payload);
      const out = await jevRerank(SUMMARIES, { kernel: { execute } });
      expect(out.reranked).toBe(false);
      expect(out.winnerIndex).toBe(0);
    }
  });

  it("identical summaries are served from cache (no second kernel call)", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn().mockResolvedValue(JSON.stringify([1]));

    await jevRerank(SUMMARIES, { kernel: { execute } });
    const second = await jevRerank(SUMMARIES, { kernel: { execute } });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(second.winnerIndex).toBe(1);
  });

  it("without an API key the decision is skipped before touching the kernel", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    delete process.env.TYPESAFE_API_KEY;
    const execute = vi.fn();

    const out = await jevRerank(SUMMARIES, { kernel: { execute } });

    expect(out.reason).toBe("no_key");
    expect(execute).not.toHaveBeenCalled();
  });

  it("a single summary has nothing to rerank", async () => {
    process.env.POLYREPL_JEV_RERANK = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const execute = vi.fn();

    const out = await jevRerank(["only one"], { kernel: { execute } });

    expect(out).toEqual({ winnerIndex: 0, loserIndex: -1, reranked: false, reason: "single_result" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("journal record documents the archive decision (Plan §11.2 logs)", () => {
    const rec = rerankJournalRecord(
      { winnerIndex: 1, loserIndex: 0, reranked: true, reason: "jev_decided" },
      42.6,
    );

    expect(rec).toEqual({
      event: "jev_rerank",
      uc_id: "F.2",
      winner_index: 1,
      loser_archived: true,
      archived_reason: "jev_rerank_lost",
      latency_ms: 43,
      cache: "miss",
    });
  });

  it("journal record marks nothing archived when Jev stayed out of the way", () => {
    const rec = rerankJournalRecord(
      { winnerIndex: 0, loserIndex: 1, reranked: false, reason: "flag_off" },
      3,
    );

    expect(rec.loser_archived).toBe(false);
    expect(rec.archived_reason).toBeNull();
  });
});
