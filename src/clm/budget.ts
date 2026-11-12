// src/clm/budget.ts
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// RF-CLM-027: budget tracking (simple counter).
// Tracks tokens used vs. tokens remaining; the CLM extension reads/writes
// this via the session_persistence module (Commit 8) to keep the budget
// across turns.
export const DEFAULT_BUDGET_TOKENS = 200000;

export interface ClmBudget {
  total: number;
  used: number;
}

/** Create a fresh budget. Defaults to 200k tokens. */
export function newBudget(initial: number = DEFAULT_BUDGET_TOKENS): ClmBudget {
  return { total: initial, used: 0 };
}

/** Add tokens to the used counter. */
export function recordUsage(b: ClmBudget, tokens: number): void {
  if (tokens <= 0) return;
  b.used += tokens;
}

/** Tokens remaining = total - used (never negative; use clampUsage first). */
export function getRemaining(b: ClmBudget): number {
  return Math.max(0, b.total - b.used);
}

/** Used / total as a percentage in [0, 100]. */
export function getUsagePercent(b: ClmBudget): number {
  if (b.total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((b.used / b.total) * 100)));
}

/** True when remaining <= 0. */
export function isOverBudget(b: ClmBudget): boolean {
  return getRemaining(b) <= 0;
}

/** Clamp used to total (idempotent). */
export function clampUsage(b: ClmBudget): void {
  if (b.used > b.total) b.used = b.total;
  if (b.used < 0) b.used = 0;
}

/** Reset the used counter to 0. */
export function reset(b: ClmBudget): void {
  b.used = 0;
}
