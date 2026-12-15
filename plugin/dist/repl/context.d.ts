import { type LocaleId } from "../i18n/index.js";
import { type NarrativeDeadline } from "./narrative-deadline.js";
/** RNF-22: hard cap for any context (specific or general), in chars. */
export declare const CONTEXT_CAP = 1500;
export interface ActionEvidence {
    /** The script that was executed ([INPUT]) — Lua or Python per active mode. */
    input: string;
    /** The captured output ([OUTPUT]). */
    output: string;
    /** Whether execution succeeded. */
    ok: boolean;
    /** Error message when ok=false. */
    error?: string;
    /** Turn duration in milliseconds. */
    durationMs: number;
}
export interface AgentContextState {
    /** Rolling general context — the only text shown in [CONTEXT]. */
    general: string;
    /** Latest action-specific context. */
    specific: string;
    /** Number of context updates so far (1-based). */
    turn: number;
    /** ISO-8601 UTC timestamp of this update. */
    updated_at: string;
}
export interface PreviousContext {
    general: string;
    turn: number;
}
export interface ContextResult {
    /** New state to persist, or null when generation was impossible (RF-76). */
    state: AgentContextState | null;
    /** True when a merge subcall produced the general (RF-73). */
    merged: boolean;
    /** True when at least one sub-LLM call succeeded. */
    llmUsed: boolean;
    /** Explicit degradation notice (RF-76), when applicable. */
    notice?: string;
}
/** Injected sub-LLM call (Strategy seam; the per-turn rlm.llmQuery in production). */
export type ContextLlmQuery = (prompt: string) => Promise<string>;
/**
 * RF-UX-CTX: is this [CONTEXT] body a DEGRADATION NOTICE rather than a
 * narrative? The learner pipeline falls back to the notice when the sub-LLM
 * could not produce a context (RF-76). A notice must NOT be promoted to the
 * collapsed preview's main content — it carries no information about the
 * action, so the frame keeps its metadata summary instead.
 *
 * Every notice shape starts with "(context " (unavailable / merge failed);
 * a real narrative is prose and never wrapped in parentheses.
 */
export declare function isContextDegradationNotice(body: string): boolean;
/** RF-94/RF-204 (JS surface) + RF-JR-93/RF-LP-93: backend language under analysis. */
export type ContextLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/** Build the SPECIFIC-analysis prompt for one action. */
export declare function buildSpecificPrompt(action: ActionEvidence, 
/** RF-94: language hint for the INPUT label + prompt fence. Default "lua". */
language?: ContextLanguage, 
/** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
uiLocale?: LocaleId): string;
/** Build the GENERAL-merge prompt: new specific + previous general -> new general. */
export declare function buildGeneralPrompt(specific: string, previousGeneral: string, 
/** RF-204: language hint — the narrator framing must match the active backend. */
language?: ContextLanguage, 
/** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
uiLocale?: LocaleId): string;
/**
 * Run the context pipeline for one action (RF-72/RF-73).
 *
 * Exactly one subcall when no previous general exists; at most two otherwise
 * (RNF-23). Degradation (RF-76): no llmQuery or a failed specific analysis
 * yields null state + notice; a failed merge degrades the general to the
 * current specific with a notice (freshest state wins over stale history).
 *
 * D29: with no previous general the valid new specific is promoted LOCALLY
 * (no merge call); a failed specific never becomes a valid general.
 * D33: when `deadline` is present, no call starts once it expired and both
 * calls run bounded by its remaining time; expiry degrades to the documented
 * budget notice instead of throwing.
 */
export declare function generateContext(action: ActionEvidence, prev: PreviousContext | null, llmQuery?: ContextLlmQuery, now?: () => Date, 
/** RF-94: language hint forwarded to buildSpecificPrompt. Default "lua". */
language?: ContextLanguage, 
/** RF-IO-15: UI locale forwarded to both prompt builders. Default = English. */
uiLocale?: LocaleId, 
/** D33: shared narrative deadline — bounds both subcalls, forbids late starts. */
deadline?: NarrativeDeadline): Promise<ContextResult>;
/**
 * RF-75: Lua snippet that reads AGENT_STATE.context back to the host.
 * Prints "<base64 general>\n<turn>" when present; prints nothing otherwise.
 */
export declare function buildContextReadSnippet(): string;
/**
 * RF-75: Lua snippet that writes AGENT_STATE.context. Payloads are base64 so
 * arbitrary context text (quotes, newlines, `]]`) is injection-safe.
 */
export declare function buildContextWriteSnippet(state: AgentContextState): string;
/** Parse the read-snippet output back into a PreviousContext (null when absent). */
export declare function parseContextReadOutput(output: string): PreviousContext | null;
/**
 * RF-75 (JS surface): JS snippet that reads AGENT_STATE.context back to the host.
 *
 * Prints ONE JSON frame (single physical line) when a general exists; prints
 * nothing otherwise. The body ends with an `if` BLOCK so the bridge
 * return-injection (RF-798) stays inert — a trailing value expression would leak
 * a phantom line into [OUTPUT].
 */
export declare function buildJsContextReadSnippet(): string;
/**
 * RF-75 (JS surface): JS snippet that writes AGENT_STATE.context.
 *
 * The payload is a JSON object literal: JSON.stringify escapes quotes,
 * backslashes and control characters, so arbitrary context text (newlines,
 * backticks, `${`, `]]`, emoji) is injection-safe. The trailing `;` keeps the
 * bridge return-injection inert (RF-798) — an assignment would otherwise be
 * returned as the turn value.
 */
export declare function buildJsContextWriteSnippet(state: AgentContextState): string;
/**
 * RF-75 (JS surface): parse the read-snippet output back into a PreviousContext.
 *
 * Scans from the LAST line backwards so decoration around the frame cannot
 * shadow it; any line that is not a JSON object with a non-empty `general`
 * string is ignored (RNF-24 fail-safe). Returns null when no frame is present.
 */
export declare function parseJsContextReadOutput(output: string): PreviousContext | null;
export declare function buildJuliaContextReadSnippet(): string;
export declare function buildJuliaContextWriteSnippet(state: AgentContextState): string;
export declare function buildSbclContextReadSnippet(): string;
export declare function buildSbclContextWriteSnippet(state: AgentContextState): string;
export declare function buildShellContextReadSnippet(): string;
export declare function buildShellContextWriteSnippet(state: AgentContextState): string;
export interface BuildContextPromptOpts {
    /** When provided, surface a one-line [MIRROR] tag with block headers. */
    mirrorSnapshot?: {
        readonly meta: {
            readonly sessionId: string;
            readonly revision: number;
        };
        readonly headers: ReadonlyArray<{
            readonly index: number;
            readonly role: string;
            readonly id: string;
            protected: boolean;
        }>;
    };
}
/**
 * Build the prompt that will be sent to the sub-LLM for [CONTEXT] generation.
 * The function is pure (string-in / string-out) and backward-compatible: when
 * `opts.mirrorSnapshot` is undefined, the prompt does NOT include a [MIRROR]
 * tag, preserving the pre-CLM behaviour byte-for-byte.
 */
export declare function buildContextPrompt(evidence: {
    input: string;
    output: string;
    ok: boolean;
    error?: string;
}, opts?: BuildContextPromptOpts): string;
