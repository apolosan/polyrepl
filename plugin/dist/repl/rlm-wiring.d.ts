import { type NarrativeDeadline } from "./narrative-deadline.js";
import { type Rlm } from "../rlm/llm-query.js";
/** Minimal ctx shape the helper reads. Loosely typed to keep the seam stable. */
export interface RlmCtx {
    cwd?: string;
    modelRegistry?: unknown;
    model?: unknown;
    /**
     * RF-221: host session identity. Needed because provider session-affinity
     * headers (opencode family) are attached on the main-agent path only, never on
     * a direct modelRegistry.complete() call from an extension.
     */
    sessionManager?: {
        getSessionId?: () => unknown;
    } | undefined;
}
/** Process env contract — tests inject a fake getter to pin values without mutating process.env. */
export interface BuildSessionRlmEnv {
    LUAREPL_RLM?: string | undefined;
}
export type EnvGetter = () => BuildSessionRlmEnv;
/**
 * Build an RLM (sub-LLM) for the current session, or null when the gate is closed.
 *
 * @param ctx          Tool ctx from the pi host (carries cwd, modelRegistry, model).
 * @param projectRoot  Absolute path used as journal destination for sub-LLM events.
 * @param envGetter    Defaults to reading process.env (tests inject a stub).
 */
export declare function buildSessionRlm(ctx: RlmCtx, projectRoot: string, envGetter?: EnvGetter): Rlm | null;
/** RF-NMCP-025: default per-narrative-call provider deadline (ms). */
export declare const NARRATIVE_TIMEOUT_DEFAULT_MS = 20000;
/** RF-NMCP-025: clamp bounds — 100 ms floor, 600 s ceiling (D27/RF-NARR-REG). */
export declare const NARRATIVE_TIMEOUT_MIN_MS = 100;
export declare const NARRATIVE_TIMEOUT_MAX_MS = 600000;
/**
 * RF-NMCP-025: resolve the narrative deadline from the environment.
 * `POLYREPL_RLM_TIMEOUT_MS` (positive integer, clamped); junk/absent = default.
 * Pure function (env injected) so tests never mutate process.env.
 */
export declare function narrativeTimeoutMs(env?: Record<string, string | undefined>): number;
/**
 * RF-NMCP-024: build the query function the four narrative generators consume —
 * `useTools: false` + the RF-NMCP-025 deadline + the turn's abort signal.
 * Returns undefined when no sub-LLM is wired so every generator keeps its
 * notice-only degradation path (RF-69 / RNF-27).
 *
 * RF-NARR-LAT-03: [options.maxTokens] is the phase OUTPUT-token budget and is
 * forwarded verbatim to the backend — the caller owns the value per phase.
 */
/**
 * RF-NARR-BUDGET-02/05: the per-call budget options of a narrative query.
 * `maxTokens` is the ANSWER room plus the thinking budget (the provider
 * ceiling); `thinkingBudgetTokens` bounds the reasoning inside it.
 */
export interface NarrativeCallOptions {
    maxTokens?: number;
    thinkingBudgetTokens?: number;
    /**
     * RF-NARR-ACCT-01: the narrative phase this call belongs to
     * ("context.query", "situation.query", "reflection.query"). It is journal
     * metadata ONLY — it is never sent to the provider.
     */
    phase?: string;
    /** RF-NARR-CAP-01: the per-call signal (aborted by the phase cap); joins the turn signals. */
    signal?: AbortSignal;
    /**
     * RF-NARR-LADDER-08: the phase lease (ms) this call is subordinate to. The rung
     * budgets derive from it and an unaffordable escalation is refused
     * (RF-NARR-LADDER-07). Ladder metadata ONLY — never sent to the provider.
     */
    leaseMs?: number;
    /**
     * RF-NARR-TRUNC-05/06: a `stopReason: "length"` answer is a FAILED rung (the
     * ladder escalates; the last rung rejects with NARRATIVE_TRUNCATED) instead of
     * a body the caller publishes half-written. Never sent to the provider.
     */
    rejectTruncated?: boolean;
    /**
     * D5: the concurrency gate key — ONE narrative request per provider on the
     * wire. When absent, no gate is acquired (legacy direct-caller compat).
     */
    providerKey?: string;
    /** RF-3125: the providerKey gate is ADAPTIVE (AIMD, up to NARRATIVE_GATE_MAX_CONCURRENCY) instead of one slot. */
    adaptiveGate?: boolean;
    /** M2: journal-only — the model this call should be attributed to. */
    model?: string;
    /** M3: journal-only turn id. */
    turnId?: string;
    /** M2: the ladder stamps the ANSWERING entry's model here for the journal. */
    modelTrace?: {
        model?: string;
        rung?: number;
    };
}
/** D5: the clock of the narrative concurrency gate (tests inject fakes). */
export interface NarrativeLadderTimers {
    now?: () => number;
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
}
/**
 * RF-3117: the class of a non-abort provider failure. The journal holds every class:
 * EmptyResponseError (438), timeouts (50), overloaded (27), connection errors (14), rate limits (3),
 * unsupported model / bad request (permanent).
 */
export type ProviderFailureClass = "transient" | "empty" | "permanent";
export declare function classifyProviderFailure(err: unknown): ProviderFailureClass;
/** RF-3117: a retry is attempted only when this much lease is left after the wait. */
export declare const NARRATIVE_RETRY_MIN_LEASE_MS = 3000;
/** RF-3117: the longest wait a retry may cost (Retry-After included). */
export declare const NARRATIVE_RETRY_MAX_WAIT_MS = 5000;
/** RF-NARR-TRUNC-06: every affordable rung answered with a length-truncated body. */
export declare class NarrativeTruncatedError extends Error {
    readonly phase: string;
    /** RF-NARR-CAUSE-02: the substantive cause carried onto the refusal. */
    firstCause?: string;
    constructor(phase: string);
}
export declare const NARRATIVE_GATE_MAX_CONCURRENCY = 4;
type GateOutcome = "ok" | "overload";
/** D5 (tests): drop every queue so a battery never inherits another's waiters. */
export declare function resetNarrativeGateForTests(): void;
/** RF-3125: the current concurrency allowed for an adaptive key (the maximum when never seen). */
export declare function narrativeGateCapacity(key: string): number;
/** RF-3125: the gate priority of a narrative phase — reflection, then situation, then the rest. */
export declare function narrativeGatePriority(phase: string): number;
/**
 * D5 / RF-3125: acquire a slot of the per-provider narrative gate. Resolves at once while the key
 * has a free slot; otherwise queues (priority, then FIFO). `release(outcome)` feeds the AIMD
 * controller of an adaptive key and hands freed slots to the most urgent waiters.
 */
export declare function acquireNarrativeGate(key: string, priority: number, timers?: NarrativeLadderTimers, adaptive?: boolean): Promise<{
    waitedMs: number;
    release: (outcome?: GateOutcome) => void;
}>;
export declare function narrativeQueryFor(rlm: Rlm | null | undefined, signal?: AbortSignal, deadline?: NarrativeDeadline, options?: NarrativeCallOptions, timers?: NarrativeLadderTimers): ((prompt: string, opts?: NarrativeCallOptions) => Promise<string>) | undefined;
/** RF-3122: the measured narrative output throughput (NARRATIVE_POOL_TOKEN_CAPACITY / 60 s). */
export declare const NARRATIVE_TOKENS_PER_SECOND = 180;
export {};
