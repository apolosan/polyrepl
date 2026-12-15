export declare const GOAL_PROMPT_EVIDENCE_CAP = 1500;
export type GoalLlmQuery = (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
export interface InferenceResult {
    ok: boolean;
    objective: string;
    criteria: string[];
    doneSentence: string;
    notice: string;
}
export declare function buildGoalPrompt(request: string): string;
export declare function parseGoalInference(raw: string): InferenceResult;
export declare function inferGoal(request: string, llmQuery?: GoalLlmQuery, projectRoot?: string): Promise<InferenceResult>;
export interface CompletionResult {
    complete: boolean;
    notice: string;
}
export declare function evaluateCompletion(objective: string, criteria: readonly string[], turnEvidence: string, llmQuery?: GoalLlmQuery, projectRoot?: string): Promise<CompletionResult>;
