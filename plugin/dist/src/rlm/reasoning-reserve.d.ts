/** The reserve never exceeds this (bounded memory and bounded request size). */
export declare const REASONING_RESERVE_MAX_TOKENS = 6144;
/**
 * RF-NARR-AGNOSTIC-08: the first-contact reserve of a reasoning model whose
 * control cannot bound the reasoning (kind floor/none). One phase lease cannot
 * pay a failed 10 s rung plus its escalation, so the first call must already fit.
 */
export declare const REASONING_RESERVE_SEED_TOKENS = 1024;
export interface ReasoningObservation {
    /** The ceiling the request actually carried. */
    sentMaxTokens: number;
    stopReason?: string;
    /** The provider's reasoning breakdown, when it reports one. */
    reasoningTokens?: number;
}
/** Pure rule: the reserve after one observation. */
export declare function nextReasoningReserve(prev: number, obs: ReasoningObservation): number;
export declare function reasoningReserveFor(key: string | undefined): number;
/** Whether this model already has a learned reserve (the seed applies only before). */
export declare function hasReasoningReserve(key: string | undefined): boolean;
/** Folds one observation into the model's reserve; returns the new value. */
export declare function recordReasoningObservation(key: string | undefined, obs: ReasoningObservation, 
/** The reserve the observed request actually carried (the seed on first contact). */
carried?: number): number;
export declare function resetReasoningReservesForTests(): void;
