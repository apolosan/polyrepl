import { type GoalState } from "./goal-state.js";
export type GoalCommand = {
    kind: "goal";
    state: "status";
} | {
    kind: "goal";
    state: "clear";
} | {
    kind: "goal";
    state: "set";
    text: string;
} | {
    kind: "goal";
    state: "invalid";
} | {
    kind: "none";
};
export declare function parseGoalCommand(raw: string | undefined): GoalCommand;
/** RF-GOAL-KEY-01: pi session id → HC_TERMINAL_ID → pid. Unsafe keys are skipped. */
export declare function resolveAgentKey(input?: {
    sessionId?: unknown;
    terminalId?: unknown;
    pid?: unknown;
}): string | undefined;
export declare function recallGoal(projectRoot?: string, agentKey?: string): GoalState | null;
export declare function rememberGoal(goal: GoalState, projectRoot?: string, agentKey?: string): void;
export declare function clearGoal(projectRoot?: string, agentKey?: string): void;
/** RF-GOAL-TTL-07: prune expired agent files; called at session open only. */
export declare function pruneExpiredGoals(projectRoot?: string, nowMs?: number, ttlMs?: number): number;
export declare function appendGoalEvent(projectRoot: string | undefined, event: "goal_set" | "goal_inferred" | "goal_completed" | "goal_cleared" | "goal_degraded" | "goal_noncompliant" | "goal_rolled_back", sensitiveText: string, meta?: Record<string, unknown>): void;
