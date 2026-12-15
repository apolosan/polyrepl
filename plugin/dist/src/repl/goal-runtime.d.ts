import { type GoalLlmQuery } from "./goal-inference.js";
import { type GoalState } from "./goal-state.js";
type Content = Array<{
    type: "text";
    text: string;
}>;
export declare function attachGoalToResult(content: Content, goal: GoalState | null, label?: string): Content;
export interface FinalizeDeps {
    /** RF-GOAL-OFF-04: root used by the single GOAL kill-switch evaluator. */
    projectRoot?: string;
    query?: GoalLlmQuery;
    clear: () => void;
    append: (event: string, text: string, meta?: Record<string, unknown>) => void;
    now?: () => string;
}
export declare function finalizeGoalTurn(goal: GoalState | null, turnEvidence: string, deps: FinalizeDeps): Promise<{
    released: boolean;
    notice: string;
}>;
export {};
