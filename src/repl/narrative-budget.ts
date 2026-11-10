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
 * The token capacity of the shared narrative pool: 20 s at the measured
 * ~180 output tokens/s. The sequential chain (specific + merge + situation)
 * must fit it, or the deadline degrades the last phase.
 */
export const NARRATIVE_POOL_TOKEN_CAPACITY = 3600;
