/** The closed set of degradation causes. */
export type NarrativeDegradationCause = "budget" | "reasoning-only" | "truncated" | "provider" | "no-model" | "cache-miss";
/** Where a narrative section's body came from. */
export type NarrativeQuality = "model" | "stale-model" | "deterministic" | "omitted";
/** RF-NARR-CAUSE-01: the closed BASE taxonomy of a degraded section. */
export declare const NARRATIVE_DEGRADATION_CAUSES: readonly NarrativeDegradationCause[];
/** Every rung of the quality ladder. */
export declare const NARRATIVE_QUALITY_LADDER: readonly NarrativeQuality[];
/** True when the value is one of the named causes. */
export declare function isNarrativeDegradationCause(value: unknown): value is NarrativeDegradationCause;
/**
 * Classify a degradation into EXACTLY ONE typed cause.
 *
 * The order is the diagnosis order: no model at all beats everything, a
 * reasoning-only answer beats a generic failure, and a budget exhaustion is
 * never a provider fault.
 */
export declare function classifyDegradation(input: {
    /** Whether a sub-LLM was available for the call. */
    hasModel: boolean;
    /** Whether the answer carried the deliberation instead of prose. */
    reasoningOnly?: boolean;
    /** The failure, when the call failed. */
    error?: unknown;
    /** RF-NARR-CAUSE-02: the FIRST substantive failure's cause carried on the error. */
    carriedCause?: string;
}): NarrativeDegradationCause;
/** Where a section's body came from. */
export declare function narrativeQuality(input: {
    /** Whether the section is rendered at all. */
    present: boolean;
    /** Whether a model body backs it. */
    llmUsed: boolean;
    /** Whether the body was carried from an earlier turn. */
    stale?: boolean;
}): NarrativeQuality;
/**
 * Render the typed causes for the [LEARNING] section: one entry per degraded
 * section, so each section names EXACTLY ONE cause.
 */
export declare function renderDegradationCauses(causes: readonly {
    section: string;
    cause: NarrativeDegradationCause;
}[]): string;
