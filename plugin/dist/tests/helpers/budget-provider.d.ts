export interface BudgetProviderOptions {
    maxTokens?: number;
    /**
     * pi-ai's ThinkingLevel (RF-NARR-PROVIDER-01). Absent => the provider
     * applies the model's own off level (the reasoning-off escalation).
     */
    reasoningEffort?: string;
    /** pi-ai's per-level thinking budget object. */
    thinkingBudgets?: Record<string, number>;
}
export interface BudgetCall {
    kind: string;
    /** The ceiling the caller asked for (undefined = uncapped). */
    ceiling: number | undefined;
    /** Reasoning tokens charged against the ceiling. */
    thinkingTokens: number;
    /** Tokens left for the answer after the reasoning. */
    answerRoom: number;
    /** True when the answer did not fit — the production failure. */
    truncated: boolean;
    options: BudgetProviderOptions | undefined;
}
export interface BudgetRegistry {
    calls: BudgetCall[];
    complete(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
}
/** Measured reasoning size of the reference model on a narrative prompt. */
export declare const REASONING_TOKENS = 900;
/**
 * The thinking budget the request bounds the reasoning to.
 *
 * RF-NARR-PROVIDER-01: the bound is resolved ONLY from pi-ai's vocabulary —
 * `reasoningEffort` plus the per-level `thinkingBudgets` object. The legacy
 * `thinkingEnabled` / `thinkingBudgetTokens` keys are GONE: no provider reads
 * them, so honouring them here would have modelled a provider that obeys a
 * control the real provider never receives (the "parallel reality" that hid
 * the 2026-11-11 incident).
 *
 * pi-ai: `thinkingBudgetForLevel(level, customBudgets)` = the per-level budget
 * when present, else `DEFAULT_THINKING_BUDGETS[level]`; no level requested
 * means the model reasons OFF.
 */
export declare function thinkingBudgetOf(options: BudgetProviderOptions | undefined): number | undefined;
/**
 * Build the fake registry. `replies` maps a phase kind ("specific", "merge",
 * "reflection", "situation") to the text the model would answer.
 */
export interface BudgetRegistryOptions {
    /**
     * Model a provider that IGNORES the thinking budget: every call is truncated
     * inside the reasoning phase unless the request disables the reasoning
     * outright (thinkingEnabled === false) — the RF-NARR-BUDGET-05 escalation case.
     */
    truncateAll?: boolean;
    /**
     * RF-NARR-PROVIDER-01: model the MEASURED provider of the 2026-11-11
     * incident — the reasoning consumes the whole ceiling whatever the request
     * asks for (observed: reasoningTokens 1535 of maxTokens 1536, stopReason
     * "length"). The request's reasoning control is IGNORED.
     */
    ignoresThinkingBudget?: boolean;
}
export declare function makeBudgetRegistry(replies: Record<string, string>, registryOptions?: BudgetRegistryOptions): BudgetRegistry;
/** A minimal model object for the host-registry backend. */
export declare function fakeModel(): never;
