// src/rlm/jev_pre_router.ts — Speculative fan-out pre-router (Plan §6 Passo 1.1).
//
// Before the orchestrator (orchestrator.ts) dispatches 2 sub-LLM subagents per the
// RF-162 cap, Jev is asked to RANK candidate strategies. Only the top-N are spawned;
// the rest is logged in journal.ts as `sub_llm_skipped` and not executed.
//
// Hook opt-in via env `POLYREPL_JEV_FANOUT=1` (default off — preserves
// `DEFAULT_MAX_CONCURRENT=2` behavior).

import type { Subtask } from "../repl/subtasks.js";

export interface PreRouterCtx {
  /** PYREPL kernel handle — execute(code) runs Python and returns stdout-trimmed value. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

/**
 * Rank `candidates` via Jev (via PYREPL kernel) and return the top-N.
 * Pure orchestration: no subagents are spawned here — only ranking + selection.
 *
 * Strategy (Plan F.1):
 *   1. If Jev disabled (POLYREPL_JEV_FANOUT !== "1") or env no key → return first `top_n`
 *   2. Build Python snippet that calls `helpers.jev_ranker.rank(candidates, top_n)`
 *   3. Parse JSON result, return top-N candidate dicts (preserving original refs in caller)
 *
 * Returns the top-N candidates (NOT spawned yet — orchestrator does that next).
 */
export async function jevPreRouter(
  candidates: Subtask[],
  topN: number,
  ctx: PreRouterCtx,
): Promise<Subtask[]> {
  // Guard rails: F.1 is opt-in; default behavior (no pre-router) is to take first `topN`.
  if (process.env.POLYREPL_JEV_FANOUT !== "1") {
    return candidates.slice(0, topN);
  }
  if (!process.env.TYPESAFE_API_KEY && candidates.length > topN) {
    // No key → fall back to plain first-N; caller decides whether to log a warning.
    return candidates.slice(0, topN);
  }
  if (candidates.length <= topN) {
    return candidates;
  }

  // Build Python snippet (Jev call via helpers.jev_ranker.rank).
  // The snippet returns a JSON array of the original candidate dicts in the
  // ranked order — keys are preserved (Python dict → JSON object).
  const pySnippet = `
from helpers import jev_ranker
import json
candidates = ${JSON.stringify(candidates)}
top_n = ${topN}
print(json.dumps(jev_ranker.rank_indices(candidates, top_n=top_n)))
`.trim();

  // Execute via PYREPL kernel. The kernel returns stdout-trimmed string.
  //
  // Failure containment: a kernel error (JevUnavailable from the Python adapter,
  // timeout, circuit open) must NOT reach the caller — the documented failure mode
  // is "fall back to the first N candidates" (docs/TYPESAFE_WIRING.md §5, plan §11.2).
  let rawResult: unknown;
  try {
    rawResult = await ctx.kernel.execute(pySnippet);
  } catch {
    return candidates.slice(0, topN);
  }
  if (typeof rawResult !== "string") {
    // Defensive: if the kernel returned something unexpected, fall back to first-N.
    return candidates.slice(0, topN);
  }

  // The kernel speaks POSITIONS, not objects: JSON cannot preserve reference
  // identity, and the orchestrator matches ranked entries by identity. Mapping
  // positions back to the original array keeps the references intact.
  try {
    const positions = JSON.parse(rawResult) as unknown;
    if (!Array.isArray(positions) || positions.length === 0) {
      return candidates.slice(0, topN);
    }
    const picked: Subtask[] = [];
    const seen = new Set<number>();
    for (const value of positions) {
      const index = typeof value === "number" ? value : Number.NaN;
      if (!Number.isInteger(index) || index < 0 || index >= candidates.length) continue;
      if (seen.has(index)) continue;
      seen.add(index);
      const pickedCandidate = candidates[index];
      if (pickedCandidate) picked.push(pickedCandidate);
    }
    return picked.length > 0 ? picked : candidates.slice(0, topN);
  } catch {
    return candidates.slice(0, topN);
  }
}
