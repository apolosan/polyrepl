export declare const NARRATIVE_TOTAL_DEFAULT_MS = 60000;
export declare const NARRATIVE_TOTAL_MIN_MS = 1000;
export declare const NARRATIVE_TOTAL_MAX_MS = 60000;
export declare const TURN_CEILING_MS = 60000;
export declare const NARRATIVE_FINALIZATION_RESERVE_MS = 500;
export declare const HOST_CALL_CEILING_MS: number;
/** POLYREPL_NARRATIVE_TOTAL_MS, clamped to [1000, 20000]; junk/absent -> 20_000 (RF-NARR-LAT, RNF-SF-01). */
export declare function narrativeTotalMs(env?: Record<string, string | undefined>): number;
/**
 * PRE-2: the finalization reserve = 500 + min(5 000, remaining) — the snapshot
 * dump and the context write behind the narrative share this bound, so the
 * turn cannot overrun its ceiling from below.
 */
export declare function turnReserveMs(remainingMs: number): number;
/**
 * effective = min(configuredMs, max(0, ceilingMs - elapsedMs - reserve)) where
 * the reserve is the PRE-2 dynamic one. `ceilingMs` defaults to the 60 s turn
 * ceiling; a labelled turn passes its grant so a small grant binds the pool.
 */
export declare function narrativeEffectiveBudgetMs(configuredMs: number, elapsedMs: number, ceilingMs?: number): number;
/** effective = max(0, HOST_CALL_CEILING_MS - elapsedMs) */
export declare function hostCallBudgetMs(elapsedMs: number): number;
/** RF-NARR-CAP-02: why a narrative call was rejected. */
export type NarrativeAbortCause = "phase-cap" | "deadline" | "pre-start";
/** RF-NARR-CAP-02: one observable rejection (journaled as `narrative_deadline`). */
export interface NarrativeDeadlineRejection {
    phase: string;
    abortedBy: NarrativeAbortCause;
    remainingMs: number;
    elapsedMs: number;
}
export declare class NarrativeDeadlineExceededError extends Error {
    readonly phase: string;
    readonly abortedBy: NarrativeAbortCause;
    /** RF-NARR-CAUSE-02: the FIRST substantive failure's cause, when carried. */
    readonly firstCause?: string;
    constructor(phase: string, abortedBy?: NarrativeAbortCause, firstCause?: string);
}
export interface NarrativeDeadline {
    readonly totalMs: number;
    readonly startedAt: number;
    remainingMs(): number;
    expired(): boolean;
    readonly signal: AbortSignal;
    run<T>(phase: string, fn: (signal: AbortSignal) => Promise<T>, capMs?: number): Promise<T>;
    guard<T>(phase: string, p: Promise<T>): Promise<T>;
}
export declare function createNarrativeDeadline(opts?: {
    totalMs?: number;
    now?: () => number;
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
    /** RF-NARR-CAP-02: observer of every rejection; a throwing observer is ignored. */
    onReject?: (rejection: NarrativeDeadlineRejection) => void;
    /** M5: a fn that RESOLVES after the cap/pool settled is refused-late — the
     *  journal learns the answer existed but was never published. */
    onLate?: (info: {
        phase: string;
        elapsedMs: number;
    }) => void;
}): NarrativeDeadline;
