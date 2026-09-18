// src/rlm/jev_rerank.ts — F.2 subagent result reranking (Plan §6 Passo 1.3).
//
// After the orchestrator has run its subagents (Passo 1.4 wires this in), the
// competing results are RE-RANKED: the winner feeds the trunk handoff and the
// loser is archived with `archived_reason = "jev_rerank_lost"`.
//
// Design (Plan §11.2):
//   - Input : N summaries (typically 2 subagent results).
//   - Output: { winnerIndex, loserIndex, reranked, reason } — indices only, so the
//             caller keeps full control over the result objects.
//   - Cache : sha256(join(summaries))[:16] — a rerank is a pure function of the
//             summaries, so replaying it must not cost a second API call.
//   - Failure: JevUnavailable ⇒ winner = input order (index 0). Never throws.
//
// The scoring itself is delegated to Python `helpers.jev_ranker.rank_indices`
// (single source of truth for the Jev Score rubric + circuit-breaker + cache).
//
// Kill switch: `POLYREPL_JEV_RERANK=1` opts in; anything else (including "0")
// keeps the pre-existing order.

import { createHash } from "node:crypto";

export interface RerankCtx {
  /** PYREPL kernel handle — execute(code) runs Python and returns stdout. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

export interface RerankOutcome {
  /** Index of the winning summary (0 when Jev is off/unavailable). */
  winnerIndex: number;
  /** Index of the archived summary, or -1 when there is nothing to archive. */
  loserIndex: number;
  /** True only when Jev actually decided the order. */
  reranked: boolean;
  /** Why the order was (or was not) changed — feeds journal.ts telemetry. */
  reason: "flag_off" | "single_result" | "no_key" | "jev_decided" | "fallback";
}

/** Journal record for the `jev_rerank` event (Plan §11.2 logs). */
export interface RerankJournalRecord {
  event: "jev_rerank";
  uc_id: "F.2";
  winner_index: number;
  loser_archived: boolean;
  archived_reason: "jev_rerank_lost" | null;
  latency_ms: number;
  cache: "hit" | "miss";
}

/** Bounded FIFO cache: reranking the same summaries never pays twice. */
const CACHE_MAX = 128;
const cache = new Map<string, number>();

/** Test seam — clears the module cache (mirrors helpers.jev.clear_cache()). */
export function clearRerankCache(): void {
  cache.clear();
}

function cacheKey(summaries: readonly string[]): string {
  return createHash("sha256")
    .update(JSON.stringify(summaries.map((s) => String(s))))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Rank `summaries` with Jev and return the winning index.
 * Never throws: every failure mode degrades to the input order.
 */
export async function jevRerank(
  summaries: readonly string[],
  ctx: RerankCtx,
): Promise<RerankOutcome> {
  if (process.env.POLYREPL_JEV_RERANK !== "1") {
    return { winnerIndex: 0, loserIndex: summaries.length > 1 ? 1 : -1, reranked: false, reason: "flag_off" };
  }
  if (summaries.length < 2 || !ctx?.kernel?.execute) {
    return { winnerIndex: 0, loserIndex: summaries.length > 1 ? 1 : -1, reranked: false, reason: "single_result" };
  }
  if (!process.env.TYPESAFE_API_KEY) {
    return { winnerIndex: 0, loserIndex: 1, reranked: false, reason: "no_key" };
  }

  const loserIndex = (winner: number): number => summaries.findIndex((_, i) => i !== winner);

  const key = cacheKey(summaries);
  const cached = cache.get(key);
  if (cached !== undefined && cached >= 0 && cached < summaries.length) {
    return { winnerIndex: cached, loserIndex: loserIndex(cached), reranked: true, reason: "jev_decided" };
  }

  const pySnippet = `
from helpers import jev_ranker
import json
candidates = ${JSON.stringify(summaries.map((s) => ({ intent: String(s) })))}
print(json.dumps(jev_ranker.rank_indices(candidates, top_n=1)))
`.trim();

  try {
    const raw = await ctx.kernel.execute(pySnippet);
    if (typeof raw !== "string") {
      return { winnerIndex: 0, loserIndex: 1, reranked: false, reason: "fallback" };
    }
    const positions = JSON.parse(raw) as unknown;
    const winner = Array.isArray(positions) ? positions[0] : undefined;
    if (typeof winner !== "number" || !Number.isInteger(winner) || winner < 0 || winner >= summaries.length) {
      return { winnerIndex: 0, loserIndex: 1, reranked: false, reason: "fallback" };
    }
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, winner);
    return { winnerIndex: winner, loserIndex: loserIndex(winner), reranked: true, reason: "jev_decided" };
  } catch {
    return { winnerIndex: 0, loserIndex: 1, reranked: false, reason: "fallback" };
  }
}

/**
 * Build the `jev_rerank` journal record (Plan §11.2). Pure — the caller owns
 * persistence, so the record can be asserted without touching the filesystem.
 */
export function rerankJournalRecord(
  outcome: RerankOutcome,
  latencyMs: number,
  cacheState: "hit" | "miss" = "miss",
): RerankJournalRecord {
  const archived = outcome.reranked && outcome.loserIndex >= 0;
  return {
    event: "jev_rerank",
    uc_id: "F.2",
    winner_index: outcome.winnerIndex,
    loser_archived: archived,
    archived_reason: archived ? "jev_rerank_lost" : null,
    latency_ms: Math.max(0, Math.round(latencyMs)),
    cache: cacheState,
  };
}
