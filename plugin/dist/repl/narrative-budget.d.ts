/**
 * pi-ai's MIN_ANSWER_TOKENS: the floor a provider ceiling must clear, or the
 * provider's own answer-room clamp zeroes the thinking budget and the reasoning
 * becomes unbounded again.
 */
export declare const MIN_ANSWER_TOKENS = 1024;
/**
 * The bounded reasoning budget per narrative call (~1.4 s at the measured
 * 180 tok/s). It is a CAP, not a target: the reasoning may stop earlier.
 */
export declare const NARRATIVE_THINKING_TOKENS = 256;
/**
 * The answer room each narrative section needs — the tokens its body occupies
 * (the section caps are 2000/2000/4000 characters).
 */
export declare const NARRATIVE_ANSWER_TOKENS: {
    readonly context: 768;
    readonly situation: 768;
    readonly reflection: 1280;
};
/** The provider ceiling for a phase: the answer room plus the thinking budget. */
export declare function narrativeCeiling(answerTokens: number): number;
/**
 * The token capacity of the shared narrative pool: 60 s at the measured
 * ~180 output tokens/s (RNF-SF-01 amended 2026-11-10 from the 20 s pool).
 * The post-script chain (specific + merge) plus the stage B verdict must fit
 * it, or the deadline degrades the last phase.
 */
export declare const NARRATIVE_POOL_TOKEN_CAPACITY = 10800;
/**
 * RF-NARR-LADDER-02 (amended 2026-11-11, owner decision): the ladder is the
 * NOMINAL 10 s -> 15 s -> 25 s table, ALWAYS. The rung budget is a provider
 * HINT (providers ignore it — 10 000 ms requested, up to 39 276 ms observed):
 * the only real deadline for a rung is its PHASE lease, enforced by the
 * narrative deadline's per-call cap. Every rung runs with the reasoning OFF
 * (noThinking, RF-3110): the whole ceiling is answer room.
 *
 * `NARRATIVE_RUNG_SHARES` survives as the documented ADMISSION split (the
 * proportion of the lease each rung was designed to consume) — it is never a
 * timeout source again: a lease-relative ladder was unsatisfiable by
 * construction and cut answers that arrived late-but-in-lease.
 */
export declare const NARRATIVE_RUNG_MS: readonly number[];
export declare const NARRATIVE_RUNG_SHARES: readonly number[];
export declare const NARRATIVE_RUNG_NO_THINKING: readonly boolean[];
/**
 * RF-NARR-LADDER-07: the lease left before an escalation must cover the next
 * rung PLUS this margin, or the rung is refused before any provider call.
 */
export declare const NARRATIVE_RUNG_SAFETY_MARGIN_MS = 1000;
/**
 * The timeout of one ladder rung, clamped to the last rung — NOMINAL ALWAYS.
 * `leaseMs` is accepted and IGNORED (callers keep passing it): the phase lease
 * is enforced by the deadline's per-call cap, never by a host rung timer.
 */
export declare function narrativeRungMs(rung: number, _leaseMs?: number): number;
/** Whether a ladder rung runs with the reasoning OFF. */
export declare function narrativeRungNoThinking(rung: number): boolean;
