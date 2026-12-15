export declare const DEFAULT_BUDGET_TOKENS = 200000;
export interface ClmBudget {
    total: number;
    used: number;
}
/** Create a fresh budget. Defaults to 200k tokens. */
export declare function newBudget(initial?: number): ClmBudget;
/** Add tokens to the used counter. */
export declare function recordUsage(b: ClmBudget, tokens: number): void;
/** Tokens remaining = total - used (never negative; use clampUsage first). */
export declare function getRemaining(b: ClmBudget): number;
/** Used / total as a percentage in [0, 100]. */
export declare function getUsagePercent(b: ClmBudget): number;
/** True when remaining <= 0. */
export declare function isOverBudget(b: ClmBudget): boolean;
/** Clamp used to total (idempotent). */
export declare function clampUsage(b: ClmBudget): void;
/** Reset the used counter to 0. */
export declare function reset(b: ClmBudget): void;
