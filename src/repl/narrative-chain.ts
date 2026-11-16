// src/repl/narrative-chain.ts
//
// RF-3119 (I5, owner decision 2026-11-16): the narrative fallback models come from the models the pi
// agent already has configured (`modelRegistry.getAvailable()`), are ALWAYS fallbacks behind the
// session model, and are ranked cheapest first — free first. No polyrepl configuration exists.
import { buildSessionRlm, type RlmCtx } from "./rlm-wiring.js";
import { narrativeSuccessRate } from "./narrative-profile.js";

/** The longest fallback chain a narrative call may walk. */
export const NARRATIVE_FALLBACK_MAX = 3;

interface ModelLike {
  provider?: unknown;
  id?: unknown;
  input?: unknown;
  cost?: { input?: unknown; output?: unknown };
}

const keyOf = (m: ModelLike): string => `${String(m.provider)}/${String(m.id)}`;

/** Per-token price (input + output); an unknown price ranks LAST, never as free. */
function priceOf(m: ModelLike): number {
  const c = m.cost;
  return c && typeof c.input === "number" && typeof c.output === "number" ? c.input + c.output : Number.POSITIVE_INFINITY;
}

/** 1 when the profile shows the model failing most of the time (RF-3120), else 0. */
function unhealthy(m: ModelLike): number {
  const rate = narrativeSuccessRate(keyOf(m));
  return rate !== undefined && rate < 0.5 ? 1 : 0;
}

/** RF-3119: authenticated text models other than the primary, free first, then by price. */
export function rankFallbackModels<T extends ModelLike>(
  models: readonly T[],
  primary: ModelLike,
  hasAuth: (m: T) => boolean = () => true,
  max = NARRATIVE_FALLBACK_MAX,
): T[] {
  const primaryKey = keyOf(primary);
  const authed = (m: T): boolean => {
    try {
      return hasAuth(m) !== false;
    } catch {
      return false;
    }
  };
  return models
    .filter(
      (m) =>
        m !== null &&
        typeof m === "object" &&
        typeof m.id === "string" &&
        keyOf(m) !== primaryKey &&
        (!Array.isArray(m.input) || (m.input as unknown[]).includes("text")) &&
        authed(m),
    )
    .sort((a, b) => {
      const pa = priceOf(a);
      const pb = priceOf(b);
      if (pa !== pb) return pa < pb ? -1 : 1;
      return unhealthy(a) - unhealthy(b) || keyOf(a).localeCompare(keyOf(b));
    })
    .slice(0, max);
}

export interface NarrativeChainEntry {
  model: string;
  llmQuery: (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
}

/** RF-3119: the fallback chain of the session; [] whenever the registry cannot provide one. */
export function buildNarrativeModelChain(ctx: RlmCtx, projectRoot: string): NarrativeChainEntry[] {
  const registry = ctx.modelRegistry as
    | { getAvailable?: () => unknown; hasConfiguredAuth?: (m: unknown) => boolean }
    | undefined;
  if (!registry || typeof registry.getAvailable !== "function" || !ctx.model) return [];
  let models: unknown;
  try {
    models = registry.getAvailable();
  } catch {
    return [];
  }
  if (!Array.isArray(models)) return [];
  const hasAuth = (m: ModelLike): boolean =>
    typeof registry.hasConfiguredAuth === "function" ? registry.hasConfiguredAuth(m) !== false : true;
  return rankFallbackModels(models as ModelLike[], ctx.model as ModelLike, hasAuth).flatMap((model) => {
    const rlm = buildSessionRlm({ ...ctx, model }, projectRoot);
    return rlm ? [{ model: keyOf(model), llmQuery: (p: string, o?: Record<string, unknown>) => rlm.llmQuery(p, o as never) }] : [];
  });
}
