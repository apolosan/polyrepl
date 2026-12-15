/** The hard maximum a grant may reach (the tool schema's upper bound). */
export declare const TURN_TIMEOUT_MAX_MS = 1800000;
/** The documented default grant when the caller passes none. */
export declare const TURN_TIMEOUT_DEFAULT_MS = 120000;
/** The documented lower bound (the tool schema's minimum). */
export declare const TURN_TIMEOUT_MIN_MS = 100;
/**
 * PRE-3: the ONE timeout rule of the six backends.
 *
 * The backends had drifted: js/julia/sbcl/shell clamped the caller's
 * timeout_ms, lua/python did not clamp at all, and the DEFAULTS were 120 000
 * (js/lua/python), 60 000 (julia), 30 000 (sbcl) and 10 000 (shell) — while
 * the REGISTERED tool (polyrepl, the only one pi sees since RF-99) documents
 * "default 120000" for every language. The agent was told one contract and
 * given another.
 *
 * The clamp is defence in depth: the typebox schema already rejects a value
 * outside [100, 1 800 000], so this only matters for a caller that reaches
 * the backend directly.
 */
export declare function clampTurnTimeoutMs(value: number | undefined): number;
/** The effective ceiling of one turn. */
export interface TurnCeiling {
    /** The ceiling the turn must finish inside. */
    ceilingMs: number;
    /** Whether the turn carries the timeout-tolerance label. */
    tolerant: boolean;
    /** Which explicit signal produced the label. */
    tolerantBy: "none" | "flag" | "timeout_ms";
}
/**
 * Resolve the turn ceiling.
 *
 *   unlabelled => 60 000 ms, whatever timeout_ms says (the ceiling binds the
 *                  WHOLE turn, and a long script may not push the turn past it);
 *   labelled   => the caller's grant (timeout_ms), clamped by the hard
 *                  maximum, with NO floor — a grant below 60 000 ms is honored.
 */
export declare function resolveTurnCeilingMs(opts: {
    timeoutMs?: number;
    /** The explicit tolerance flag (the tool parameter, never inferred). */
    tolerance?: boolean;
}): TurnCeiling;
/**
 * PRE-1: the SCRIPT deadline of one turn.
 *
 *   labelled   => the caller's grant, clamped to [TURN_TIMEOUT_MIN, MAX];
 *   unlabelled => min(explicit timeout_ms or the documented default, the
 *                  ceiling minus the finalization reserve) — a smaller
 *                  explicit timeout is honoured, a larger one is cut at the
 *                  ceiling so the whole turn (script + narrative) ends inside
 *                  60 000 ms (owner instruction 2026-11-10).
 */
export declare function scriptDeadlineMs(ceiling: TurnCeiling, explicitTimeoutMs?: number): number;
/**
 * Journal the arrival of a turn: the effective ceiling and the label.
 *
 * The write NEVER breaks the turn: the journal is observability, not the
 * contract, and a hostile project root (an unwritable path, a null byte) must
 * not turn a working script into a failed turn.
 */
export declare function appendTurnEntry(journalPath: string, ceiling: TurnCeiling): void;
/**
 * Journal the end of a turn: the wall clock, the queue wait and the ceiling.
 * Like the entry, the write never breaks the turn.
 */
export declare function appendTurnEnd(journalPath: string, ceiling: TurnCeiling, end: {
    wallMs: number;
    queueWaitMs: number;
    status: string;
}): void;
