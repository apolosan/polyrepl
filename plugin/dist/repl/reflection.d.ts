import { type NarrativeDegradationCause, type NarrativeQuality } from "./degradation-cause.js";
import { type LocaleId } from "../i18n/index.js";
export interface ReflectionInput {
    /** The Lua script that was executed. */
    input: string;
    /** The captured output (printed results). */
    output: string;
    /** Whether execution succeeded. */
    ok: boolean;
    /** Error message when ok=false. */
    error?: string;
    /** AGENT_STATE keys after execution. */
    stateKeys: string[];
    /** AGENT_STATE keys before execution (for diff evidence). */
    prevStateKeys?: string[];
    /** Duration in milliseconds. */
    durationMs: number;
    /** Script byte length. */
    scriptBytes: number;
    /** Output byte length. */
    outputBytes: number;
    /** Whether output was truncated. */
    truncated?: boolean;
    /** Whether the snapshot dump succeeded. */
    dumpOk: boolean;
    /** RF-1115: what was executed — a script (default) or a tool call (tool-call payload). */
    actionKind?: "script" | "tool";
}
export interface ReflectionResult {
    ok: boolean;
    /** Deterministic telemetry line: "action: <lang> script → ok|error · out NB (Nms) · T B/s..GB/s". */
    actionSummary: string;
    /** Sub-LLM-generated analysis body, or an explicit unavailability notice. */
    analysis: string;
    /** True when the analysis body came from a sub-LLM call. */
    llmUsed: boolean;
    /**
     * RF-NARR-CAUSE-01: the ONE typed cause of a degraded section. Absent when
     * the section is model-backed (nothing degraded).
     */
    cause?: NarrativeDegradationCause;
    /** RF-NARR-LADDER-01: where the published body came from. */
    quality: NarrativeQuality;
}
/** Injected sub-LLM call (Strategy seam; the per-turn rlm.llmQuery in production). */
export type ReflectionLlmQuery = (prompt: string) => Promise<string>;
/**
 * RNF-SF-02: the evidence the prompt carries (script + output), in bytes. The
 * prompt is the sub-LLM input: every extra byte is paid in latency, so the
 * evidence is bounded and the reflection answers from the bounded slice.
 */
export declare const REFLECTION_PROMPT_EVIDENCE_CAP: number;
/** RF-JR-93 / RF-LP-93: backend languages that can drive a reflected turn. */
export type ReflectionLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/**
 * Short action label used in the `action:` summary line. Exported for surface tests.
 * RF-1115: a tool call is labelled as a tool call — the reflection must never claim a
 * script that was never executed. The default keeps the historical script label.
 */
export declare function reflectionScriptLabel(language: ReflectionLanguage, actionKind?: "script" | "tool"): string;
export declare function generateReflection(inp: ReflectionInput, llmQuery?: ReflectionLlmQuery, 
/** RF-94: language hint for the action: line and the prompt fence. Default "lua". */
language?: ReflectionLanguage, 
/** RF-IO-15: UI locale hint for the per-locale subsection marker directive. */
uiLocale?: LocaleId): Promise<ReflectionResult>;
/**
 * RF-160: clamp any [score:+N] / [score:-N] markers in the normalized analysis
 * text to the canonical [-10, +10] range. Defensive against sub-LLM drift.
 * Idempotent: safe to apply multiple times.
 */
export declare function clampReinforcementScore(text: string): string;
/**
 * RF-NARR-LADDER-01: the section renders the deterministic `action:` line
 * EXACTLY ONCE.
 *
 * The degraded fallback body already carries the action line (it is part of
 * the deterministic evidence), so a header that always prepends it renders the
 * same telemetry twice — and a reader can believe the turn ran twice.
 */
export declare function formatReflection(result: ReflectionResult): string;
