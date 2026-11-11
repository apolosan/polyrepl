// src/rlm/reasoning-reserve.ts
//
// RF-NARR-AGNOSTIC-03/05: the per-model reasoning reserve — the extra ceiling a
// capped call needs because the model reasons inside it whatever the request
// asks (feedback controller, multiplicative growth / slow release).
//
// maxTokens is the ONE control every provider obeys. When a cut happens that
// the reasoning control could not prevent (kind != "bounded"), the next call to
// that model gets room for the reasoning it showed; the room is remembered per
// model for the process lifetime, so the next turn starts right on rung 1. A
// cap costs nothing when unused (the model stops when it is done), so the
// reserve is released slowly, never dropped.

/** The reserve never exceeds this (bounded memory and bounded request size). */
export const REASONING_RESERVE_MAX_TOKENS = 6144;
/**
 * RF-NARR-AGNOSTIC-08: the first-contact reserve of a reasoning model whose
 * control cannot bound the reasoning (kind floor/none). One phase lease cannot
 * pay a failed 10 s rung plus its escalation, so the first call must already fit.
 */
export const REASONING_RESERVE_SEED_TOKENS = 1024;
/** Headroom over the reasoning a complete answer showed. */
export const REASONING_RESERVE_HEADROOM = 1.25;
/** Release factor per complete answer that needed less room. */
export const REASONING_RESERVE_RELEASE = 0.9;

export interface ReasoningObservation {
  /** The ceiling the request actually carried. */
  sentMaxTokens: number;
  stopReason?: string;
  /** The provider's reasoning breakdown, when it reports one. */
  reasoningTokens?: number;
}

const finiteNonNeg = (n: unknown): number | undefined =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;

const clamp = (n: number): number => Math.max(0, Math.min(REASONING_RESERVE_MAX_TOKENS, Math.ceil(n)));

/** Pure rule: the reserve after one observation. */
export function nextReasoningReserve(prev: number, obs: ReasoningObservation): number {
  const p = finiteNonNeg(prev) ?? 0;
  const sent = finiteNonNeg(obs.sentMaxTokens) ?? 0;
  const reasoning = finiteNonNeg(obs.reasoningTokens);
  const shown = reasoning !== undefined ? reasoning * REASONING_RESERVE_HEADROOM : 0;
  if (obs.stopReason === "length") {
    // The true need is unknown: at least double the ceiling that was cut.
    return clamp(Math.max(shown, p + sent));
  }
  return clamp(Math.max(shown, Math.floor(p * REASONING_RESERVE_RELEASE)));
}

const reserves = new Map<string, number>();

export function reasoningReserveFor(key: string | undefined): number {
  return key === undefined ? 0 : (reserves.get(key) ?? 0);
}

/** Whether this model already has a learned reserve (the seed applies only before). */
export function hasReasoningReserve(key: string | undefined): boolean {
  return key !== undefined && reserves.has(key);
}

/** Folds one observation into the model's reserve; returns the new value. */
export function recordReasoningObservation(
  key: string | undefined,
  obs: ReasoningObservation,
  /** The reserve the observed request actually carried (the seed on first contact). */
  carried?: number,
): number {
  if (key === undefined) return 0;
  const next = nextReasoningReserve(carried ?? reasoningReserveFor(key), obs);
  if (next > 0) reserves.set(key, next);
  else reserves.delete(key);
  return next;
}

export function resetReasoningReservesForTests(): void {
  reserves.clear();
}
