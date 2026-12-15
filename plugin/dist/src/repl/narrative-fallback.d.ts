export declare const FALLBACK_TEXT_CAP = 1200;
export interface ReflectionFallbackInput {
    /** Why the sub-LLM produced nothing (verbatim reason — never swallowed). */
    reason: string;
    status: "ok" | "error";
    durationMs: number;
    /** Script/tool payload bytes. */
    bytes: number;
    outputBytes: number;
    /** AGENT_STATE key diff rendered as "added=[..] removed=[..]" or "none". */
    stateDiff: string;
    /** The deterministic telemetry line ("action: js script → ok · out 12B (34ms) · 353 B/s"). */
    actionLine: string;
    language: string;
}
export interface SituationFallbackInput {
    reason: string;
    envBody: string;
    contextGeneral?: string;
    language: string;
    turn?: number;
}
/** Deterministic [REFLECTION] body: the action line plus the turn evidence. */
export declare function buildReflectionFallback(input: ReflectionFallbackInput): string;
/** Deterministic [SITUATION] body: the failure reason plus the facts already collected. */
export declare function buildSituationFallback(input: SituationFallbackInput): string;
