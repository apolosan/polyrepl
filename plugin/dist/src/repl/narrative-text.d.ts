/** True when the body is the reasoning-only fallback, not an answer. */
export declare function isReasoningOnlyNarrative(raw: string | undefined | null): boolean;
/** The usable body: the raw answer, or "" when it is reasoning-only. */
export declare function narrativeBody(raw: string | undefined | null): string;
