// M1: the per-turn routing decision (a simple Strategy).
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// The feature flag LUAREPL_RLM=0 disables the globals injection (plan §5-M1 rollback).
// The instance is PER TURN => the budget resets naturally (RF-16).
import type { LLMBackend } from "./backend.js";
import { createRlm, type Rlm } from "./llm-query.js";

export interface HostCtxLike {
  modelRegistry?: unknown;
  model?: unknown;
  /** Test seam: inject a fake backend without touching the host (RNF-14). */
  _inject?: { backend: LLMBackend };
}

export type RlmInstance = Rlm;

export function resolveRlmForTurn(ctx: HostCtxLike | undefined): RlmInstance | null {
  if (process.env.LUAREPL_RLM === "0") return null;
  if (!ctx || !ctx.modelRegistry || !ctx.model) return null;
  const opts = {
    // the real backend joins at the tool's assembly point (createHostRegistryBackend);
    // here we accept an externally resolved backend to keep this module pure.
    backend: (ctx._inject?.backend ?? null) as never,
    budget: {},
    onEvent: undefined,
  } as Parameters<typeof createRlm>[0];
  return createRlm(opts);
}
