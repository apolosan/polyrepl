import { type GoalLlmQuery } from "./goal-inference.js";
import { type GoalState } from "./goal-state.js";
export interface GoalHookDeps {
    /** RF-GOAL-OFF-03: root for the single GOAL kill-switch evaluator. */
    projectRoot?: string;
    /** RF-GOAL-KEY-01: scope inference/degradation to one agent. */
    agentKey?: string;
    recall: () => GoalState | null;
    remember: (goal: GoalState) => void;
    /** Drops a stale goal when a new request could not be turned into one. */
    clear?: () => void;
    append: (event: string, text: string, meta?: Record<string, unknown>) => void;
    buildQuery?: () => GoalLlmQuery | undefined;
    now?: () => string;
    turnId?: () => string;
}
export declare function applyGoalBeforeAgentStart(event: {
    messageType?: string;
    prompt?: string;
}, deps: GoalHookDeps): Promise<void>;
