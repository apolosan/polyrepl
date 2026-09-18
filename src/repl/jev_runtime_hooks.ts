// src/repl/jev_runtime_hooks.ts
//
// B.3.1 — F.1/F.2 production caller wiring (Plan §6 Passo 1.2 + 1.4).
//
// `buildJevDispatchOptions` reads the per-UC env flags (POLYREPL_JEV_FANOUT /
// POLYREPL_JEV_RERANK) and returns the {preRouter, rerank} Strategy options that
// dispatchSubtasks() expects. When the flags are unset the helper returns {}
// (Branch-by-Abstraction default-off — the existing dispatch path is byte-identical).
//
// Design notes:
//   - Strategy + Decorator (dev-patterns MCP 2026-08-28): each flag enables a
//     Strategy by wrapping the underlying jev_pre_router / jev_rerank call.
//   - The kernel is captured via closure (no module-global state) so two callers
//     with two different kernels never share a strategy.
//   - Default-off preserves the existing dispatch path (RNF-32 — never breaks
//     the turn).

import { jevPreRouter } from "../rlm/jev_pre_router.js";
import { jevRerank } from "../rlm/jev_rerank.js";
import type { Subtask } from "../repl/subtasks.js";
import type { RerankDecision } from "../rlm/orchestrator.js";

export interface JevDispatchOptions {
  preRouter?: (candidates: readonly Subtask[]) => Promise<readonly Subtask[]>;
  rerank?: (summaries: readonly string[]) => Promise<RerankDecision>;
}

export interface JevKernelCtx {
  /** PYREPL kernel handle — execute(code) runs Python and returns stdout. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

/**
 * Build the {preRouter, rerank} Strategy options from the per-UC env flags.
 * Default-off: returns {} when the flags are unset.
 *
 * - POLYREPL_JEV_FANOUT=1 → enables preRouter (F.1 speculative fan-out)
 * - POLYREPL_JEV_RERANK=1 → enables rerank (F.2 subagent-result reranking)
 *
 * The kernel is captured by closure; multiple buildJevDispatchOptions calls with
 * different kernels produce independent Strategy functions.
 */
export function buildJevDispatchOptions(ctx: JevKernelCtx): JevDispatchOptions {
  const opts: JevDispatchOptions = {};

  if (process.env.POLYREPL_JEV_FANOUT === "1") {
    opts.preRouter = async (candidates) => {
      // Pass topN = 2 (the RF-162 hard cap). jevPreRouter handles flag-off + no-key
      // internally (its own guard returns the input unchanged on degradation).
      return jevPreRouter([...candidates], 2, { kernel: ctx.kernel });
    };
  }

  if (process.env.POLYREPL_JEV_RERANK === "1") {
    opts.rerank = async (summaries) => {
      return jevRerank([...summaries], { kernel: ctx.kernel });
    };
  }

  return opts;
}

/**
 * Spread `buildJevDispatchOptions` results onto a caller-supplied options bag,
 * never clobbering existing fields (signal, maxConcurrent, etc.).
 */
export function applyJevDispatchOptions<T extends object>(
  base: T,
  ctx: JevKernelCtx,
): T & JevDispatchOptions {
  const jevOpts = buildJevDispatchOptions(ctx);
  // Caller's base options win on conflict (defensive: never lose an explicit
  // caller choice to a Jev-derived option). Jev opts fill in only undefined slots.
  const merged: T & JevDispatchOptions = { ...base };
  if (jevOpts.preRouter !== undefined && (merged as Record<string, unknown>).preRouter === undefined) {
    (merged as Record<string, unknown>).preRouter = jevOpts.preRouter;
  }
  if (jevOpts.rerank !== undefined && (merged as Record<string, unknown>).rerank === undefined) {
    (merged as Record<string, unknown>).rerank = jevOpts.rerank;
  }
  return merged;
}


// =============================================================================
// F.3 (Plan §6 Passo 1.5): citation-check helper used by production callers.
// Wraps `maybeCitationCheck` (the module-level guard in src/rlm/redact.ts) with
// the F.3 contract: takes a claim + source paths, returns CitationResult.
// Default-off when POLYREPL_JEV_CITATION !== "1" or when no kernel is provided.
// =============================================================================
import { maybeCitationCheck, type CitationResult as _CitationResult } from "../rlm/redact.js";

/**
 * Bridge helper for the production F.3 citation check.
 *
 * Production callers (pyrepl.ts after dispatch, rlm-wiring.ts after a sub-LLM
 * claim) call this with the kernel they already have on hand:
 *
 *   await verifyJevCitation(
 *     "This API returns a JSON list of objects.",
 *     ["docs/TYPESAFE_USE_CASES.md", "src/repl/jev_runtime_hooks.ts"],
 *     { execute: (code) => session.execute(code, { timeoutMs: 30_000 }) }
 *   );
 *
 * The helper:
 *   - Returns `{ status: "pending", confidence: 0, sources: [] }` when the flag is off.
 *   - Returns the real result when the flag is on AND a kernel is provided.
 *   - Returns `pending` if the claim doesn't touch `docs/` or `src/` (avoid wasted calls).
 */
export async function verifyJevCitation(
  claim: string,
  sources: string[] = [],
  kernel: { execute: (code: string) => Promise<unknown> } | undefined = undefined,
): Promise<_CitationResult> {
  if (!kernel || process.env.POLYREPL_JEV_CITATION !== "1") {
    return { status: "pending", confidence: 0, sourceChunks: [] };
  }
  return maybeCitationCheck(claim, sources, { kernel });
}
