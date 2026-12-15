import type { CompleteOptions, LLMBackend, ProviderCallMeta } from "./backend.js";
export interface SubLlmEvent {
    type: "sub_llm_start" | "sub_llm_end" | "sub_llm_error";
    subcallId: string;
    durationMs?: number;
    tokensInEst?: number;
    tokensOutEst?: number;
    error?: string;
    /**
     * RF-NARR-ACCT-01: the provider's OWN accounting of the call. The journal
     * showed only an ESTIMATE (chars/4) until I1, which made the 2026-11-10
     * incident cost a whole session of archaeology.
     */
    stopReason?: string;
    usage?: ProviderCallMeta["usage"];
    /** The provider options actually sent (safe subset — no signal/headers/session). */
    options?: ProviderCallMeta["options"];
    /** The ladder rung of this attempt (1 = first try). */
    rung?: number;
    /** The narrative phase this attempt belongs to. */
    phase?: string;
    /** M1: WHICH model produced (or attempted) this call. */
    model?: string;
    /** M1: the session this call belongs to. */
    session?: string;
    /** M3: the turn this call belongs to. */
    turnId?: string;
    /** M4: ms epoch when the backend.complete call started. */
    providerStartTs?: number;
    /** M4: ms from providerStartTs to the FIRST onResponse (only when it fired). */
    ttfbMs?: number;
    /** M4: ms the call waited in the narrative concurrency gate (journal-only). */
    gateWaitMs?: number;
}
export interface RlmBudgetOptions {
    /** RF-16: max sub-calls per turn (default 16). */
    max_subcalls_per_turn?: number;
    /** RF-15: max recursion depth (default 1). */
    max_depth?: number;
    /** RF-14/RNF-11: max parallel fan-out (default 4, cap 8). */
    max_concurrent?: number;
}
export interface BudgetState {
    subcalls: number;
    tokens_in_est: number;
    tokens_out_est: number;
}
export type BatchResult = {
    ok: true;
    value: string;
} | {
    ok: false;
    error: Error;
};
export interface CreateRlmOptions {
    backend: LLMBackend;
    budget: RlmBudgetOptions;
    /** Journal observer (RF-26); text NEVER raw — redacted metadata only. */
    onEvent?: (e: SubLlmEvent) => void;
    /** M1: the journal default model of this RLM (the sub-LLM's configured model). */
    model?: string;
    /** M1: the journal default session id of this RLM. */
    session?: string;
}
export declare function createRlm(opts: CreateRlmOptions): {
    llmQuery: (prompt: string, callOpts?: CompleteOptions) => Promise<string>;
    llmQueryBatched: (prompts: readonly string[], callOpts?: CompleteOptions) => Promise<BatchResult[]>;
    rlmQuery: (query: string, ctx: string, callOpts?: CompleteOptions & {
        _depth?: number;
    }) => Promise<string>;
    getBudget: () => Readonly<BudgetState>;
    resetBudget: () => void;
};
export type Rlm = ReturnType<typeof createRlm>;
