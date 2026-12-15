import { type LocaleId } from "../i18n/index.js";
import { type NarrativeDegradationCause } from "./degradation-cause.js";
import { type ReflectionInput, type ReflectionResult } from "./reflection.js";
/** Build the stage A prompt: the 9 prose axes from [INPUT] ONLY. */
export declare function buildStageAPrompt(inp: ReflectionInput, language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell", uiLocale?: LocaleId): string;
export interface ReflectionStageA {
    /** The normalized prose body (no [reinforcement] axis). */
    analysis: string;
    llmUsed: boolean;
    /** The ONE typed cause when the stage degraded. */
    cause?: NarrativeDegradationCause;
    /** RF-3123: the prose was reused from an identical earlier script (no sub-LLM call). */
    cached?: boolean;
}
/** Stage A: the prose axes from [INPUT] only (pre-script). */
export declare function generateReflectionStageA(inp: ReflectionInput, llmQuery?: (prompt: string) => Promise<string>, language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell", uiLocale?: LocaleId): Promise<ReflectionStageA>;
/** Build the stage B prompt: ONLY the [reinforcement] verdict from [INPUT]+[OUTPUT]. */
export declare function buildStageBPrompt(inp: ReflectionInput, language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell", uiLocale?: LocaleId): string;
export interface ReflectionStageB {
    /** The model's [reinforcement] line (clamped), when produced. */
    reinforcementLine?: string;
    llmUsed: boolean;
    /** The ONE typed cause when the stage degraded. */
    cause?: NarrativeDegradationCause;
}
/** Stage B: ONLY the [reinforcement] verdict from [INPUT] + [OUTPUT] (post-script). */
export declare function generateReflectionStageB(inp: ReflectionInput, llmQuery?: (prompt: string) => Promise<string>, language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell", uiLocale?: LocaleId): Promise<ReflectionStageB>;
/**
 * Merge stage A + stage B into the [REFLECTION] result (RF-205/RF-206 hold;
 * the deterministic action line is rendered exactly once by formatReflection).
 */
export declare function mergeReflectionStages(stageA: ReflectionStageA, stageB: ReflectionStageB, inp: ReflectionInput, uiLocale?: LocaleId, 
/** RF-3112: the backend that ran the script (the action line names it). */
language?: StageLanguage): ReflectionResult;
type StageLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
export {};
