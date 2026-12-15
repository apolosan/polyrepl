import { type LocaleId } from "../i18n/index.js";
/** RF-GOAL-TTL-07: stale per-agent goal files die after seven days. */
export declare const GOAL_TTL_MS: number;
export declare const GOAL_STATE_KEYS: readonly ["__polyrepl_goal_active__", "__polyrepl_goal_text__", "__polyrepl_goal_origin__", "__polyrepl_goal_criteria__", "__polyrepl_goal_status__", "__polyrepl_goal_created_at__", "__polyrepl_goal_turn_id__"];
export type GoalOrigin = "explicit" | "inferred";
export type GoalStatus = "active" | "degraded";
export interface GoalState {
    active: true;
    text: string;
    origin: GoalOrigin;
    criteria: string[];
    status: GoalStatus;
    createdAt: string;
    turnId: string;
}
export type ValidationResult = {
    ok: true;
    value: string;
} | {
    ok: false;
    error: "invalid_type" | "empty" | "too_long" | "unicode_separator" | "reserved_marker";
};
/** Cut `input` to at most `maxBytes` UTF-8 bytes on a code-point boundary. */
export declare function clipBytes(input: string, maxBytes: number): string;
/** RF-GOAL-KEY-01: reject empty, traversal, separator and control-character keys. */
export declare function isValidAgentKey(key: unknown): key is string;
/** RF-GOAL-ISOLATION-02: one file per agent, inside `.agent/goals/`. */
export declare function goalAgentFileName(agentKey: string): string;
/** RF-GOAL-TTL-07: pure expiry check over the file's own updatedAt timestamp. */
export declare function isGoalExpired(updatedAt: unknown, nowMs: number, ttlMs?: number): boolean;
export declare function validateGoalText(input: unknown): ValidationResult;
export type CriteriaResult = {
    ok: true;
    value: string[];
} | {
    ok: false;
    error: "not_array" | "too_many" | "invalid_item";
};
export declare function validateCriteria(input: unknown): CriteriaResult;
export declare function goalPatch(goal: GoalState): Record<string, unknown>;
export declare function clearGoalPatch(): Record<string, undefined>;
export declare function parseGoalState(raw: Record<string, unknown> | null | undefined): GoalState | null;
export type GoalEvent = {
    type: "set" | "infer";
    text: unknown;
    origin?: GoalOrigin;
    criteria: unknown;
    turnId: string;
    at: string;
} | {
    type: "degrade" | "noncompliant" | "complete" | "clear";
    turnId: string;
};
export declare function transitionGoal(current: GoalState | null, event: GoalEvent): GoalState | null;
export declare function matchesTurnId(current: GoalState | null, turnId: string): boolean;
export declare function goalGuideline(goal: GoalState | null): string;
export declare function goalSectionBody(goal: GoalState | null, locale?: LocaleId): string;
export declare function goalResultBlock(goal: GoalState | null, label?: string, locale?: LocaleId): string;
