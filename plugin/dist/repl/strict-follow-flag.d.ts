/** Reserved key inside .agent/polyrepl-state.json. */
export declare const STRICT_FOLLOW_KEY = "__polyrepl_strict_follow__";
/** State file shared with the language hint, the learner flag and the reflection flag. */
/** The two sections whose closing notice the mode can harden. */
export type StrictFollowTarget = "reflection" | "recommended_actions";
/** The persisted state: both switches default to ON on a fresh install (user decision 2026-11-20). */
export interface StrictFollowState {
    reflection: boolean;
    recommended_actions: boolean;
}
export type StrictFollowToggle = {
    kind: "strict-follow";
    state: "on" | "off" | "status" | "invalid";
    target: StrictFollowTarget | "all";
} | {
    kind: "none";
};
/**
 * Pure router for the strict-follow subdomain:
 *   "strict-follow"                              -> status of both switches
 *   "strict-follow on|off"                       -> both switches
 *   "strict-follow reflection on|off"            -> the reflection switch
 *   "strict-follow recommended_actions on|off"   -> the recommendations switch
 *
 * An unknown target or verb is reported as invalid — never silently toggled.
 * Any other subdomain returns none so the existing command paths stay untouched.
 */
export declare function parseStrictFollowToggle(raw: string | undefined): StrictFollowToggle;
/** Persist one switch (or both), preserving every other key. Errors are visible. */
export declare function rememberStrictFollow(target: StrictFollowTarget | "all", enabled: boolean, projectRoot?: string): void;
/**
 * RF-SF-14: the EFFECTIVE strictness. The recommendations switch only bites while the
 * unsupervised learner is ON: with the learner off there are no recommendations to
 * follow, so the closing notice stays advisory even when the switch was persisted.
 * The reflection switch is independent of the learner.
 */
export declare function effectiveStrictFollow(projectRoot?: string): StrictFollowState;
/** Read the persisted state. A corrupt file fails SAFE (advisory); a missing one is a fresh install (ON). */
export declare function recallStrictFollow(projectRoot?: string): StrictFollowState;
