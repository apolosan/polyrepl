// src/repl/narrative-budget.ts
//
// RF-NARR-BUDGET-01..03: the narrative sub-LLM budget policy.
//
// Reasoning and the answer SHARE the provider ceiling. pi-ai states it
// plainly (openai-completions.js): "Reasoning and the answer share max_tokens
// here, so an uncapped reasoning phase can consume the whole response and leave
// no answer and no tool call". The 2026-11-08 RF-NARR-LAT change set the
// per-phase ceilings (400/300/900) BELOW pi-ai's MIN_ANSWER_TOKENS (1024) and
// sent no reasoning control, so every narrative call ended inside the reasoning
// phase: the provider answered with no text, the sections published the
// model's deliberation, and the reflection lost its reinforcement score.
//
// This module is the single source of truth for the three numbers:
//   answer room — the tokens the section needs (never below the floor);
//   thinking     — the bounded reasoning budget;
//   ceiling      — what the request asks for (answer room + thinking).
/**
 * pi-ai's MIN_ANSWER_TOKENS: the floor a provider ceiling must clear, or the
 * provider's own answer-room clamp zeroes the thinking budget and the reasoning
 * becomes unbounded again.
 */
export const MIN_ANSWER_TOKENS = 1024;

/**
 * The bounded reasoning budget per narrative call (~1.4 s at the measured
 * 180 tok/s). It is a CAP, not a target: the reasoning may stop earlier.
 */
export const NARRATIVE_THINKING_TOKENS = 256;

/**
 * The answer room each narrative section needs — the tokens its body occupies
 * (the section caps are 2000/2000/4000 characters).
 */
export const NARRATIVE_ANSWER_TOKENS = {
  context: 768,
  situation: 768,
  reflection: 1280,
} as const;

export type NarrativePhase = keyof typeof NARRATIVE_ANSWER_TOKENS;

/** The provider ceiling for a phase: the answer room plus the thinking budget. */
export function narrativeCeiling(answerTokens: number): number {
  return answerTokens + NARRATIVE_THINKING_TOKENS;
}

/**
 * The token capacity of the shared narrative pool: 60 s at the measured
 * ~180 output tokens/s (RNF-SF-01 amended 2026-11-10 from the 20 s pool).
 * The post-script chain (specific + merge) plus the stage B verdict must fit
 * it, or the deadline degrades the last phase.
 */
export const NARRATIVE_POOL_TOKEN_CAPACITY = 10_800;

/**
 * RF-NARR-LADDER-02 (amended 2026-11-11, owner decision): the ladder is the
 * NOMINAL 10 s -> 15 s -> 25 s table, ALWAYS. The rung budget is a provider
 * HINT (providers ignore it — 10 000 ms requested, up to 39 276 ms observed):
 * the only real deadline for a rung is its PHASE lease, enforced by the
 * narrative deadline's per-call cap. Every rung runs with the reasoning OFF
 * (noThinking, RF-3110): the whole ceiling is answer room.
 *
 * `NARRATIVE_RUNG_SHARES` survives as the documented ADMISSION split (the
 * proportion of the lease each rung was designed to consume) — it is never a
 * timeout source again: a lease-relative ladder was unsatisfiable by
 * construction and cut answers that arrived late-but-in-lease.
 */
export const NARRATIVE_RUNG_MS: readonly number[] = [10_000, 15_000, 25_000];
export const NARRATIVE_RUNG_SHARES: readonly number[] = [0.4, 0.35, 0.25];
// RF-3110 (owner decision 2026-11-16): the reasoning is OFF from the FIRST rung on every
// narrative phase — the sections reformat evidence; deliberation only cost latency and length cuts.
export const NARRATIVE_RUNG_NO_THINKING: readonly boolean[] = [true, true, true];

/**
 * RF-NARR-LADDER-07: the lease left before an escalation must cover the next
 * rung PLUS this margin, or the rung is refused before any provider call.
 */
export const NARRATIVE_RUNG_SAFETY_MARGIN_MS = 1_000;

/**
 * The timeout of one ladder rung, clamped to the last rung — NOMINAL ALWAYS.
 * `leaseMs` is accepted and IGNORED (callers keep passing it): the phase lease
 * is enforced by the deadline's per-call cap, never by a host rung timer.
 */
export function narrativeRungMs(rung: number, _leaseMs?: number): number {
  const i = Math.min(Math.max(rung, 1), NARRATIVE_RUNG_MS.length) - 1;
  return NARRATIVE_RUNG_MS[i]!;
}

/** Whether a ladder rung runs with the reasoning OFF. */
export function narrativeRungNoThinking(rung: number): boolean {
  const i = Math.min(Math.max(rung, 1), NARRATIVE_RUNG_NO_THINKING.length) - 1;
  return NARRATIVE_RUNG_NO_THINKING[i] === true;
}
