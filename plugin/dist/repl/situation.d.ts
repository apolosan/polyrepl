import { type LocaleId } from "../i18n/index.js";
import { type NarrativeDegradationCause, type NarrativeQuality } from "./degradation-cause.js";
export declare const SITUATION_REL: string;
/**
 * D28: emitted (not called) when the turn carries no environment content — no
 * situation call starts, no stale file is presented as current, and the
 * recommendations refresh that needs a fresh situation is skipped. There is
 * no environment collection; the body stays empty until a caller provides one.
 */
export declare const SITUATION_EMPTY_ENV_NOTICE = "situation unavailable - no environment content this turn";
/** RNF-2003: same cap as [CONTEXT]. */
export declare const SITUATION_CAP = 1500;
export interface SituationEvidence {
    /** The [ENV]/[AMBIENTE] body already rendered this turn (context only, never re-emitted). */
    envBody: string;
    /**
     * RF-NARR-OVERLAP-01: the SCRIPT of the current turn. The pre-script capture
     * knows the action but never its output; `ok` stays unset in that path.
     */
    script?: string;
    /** Rolling session context ([CONTEXT] general), when available. */
    contextGeneral?: string;
    /** Active REPL language. */
    language: "lua" | "python" | "js" | "julia" | "lisp" | "shell";
    /** 1-based turn counter, when known. */
    turn?: number;
    /** Whether the executed script succeeded. */
    ok?: boolean;
}
export interface SituationState {
    text: string;
    ts: string;
    section: "SITUATION";
    locale: LocaleId;
    degraded?: string;
}
export interface SituationResult {
    state: SituationState | null;
    llmUsed: boolean;
    notice?: string;
    /**
     * RF-NARR-CAUSE-01: the ONE typed cause of a degraded section. Absent when
     * the section is model-backed.
     */
    cause?: NarrativeDegradationCause;
    /** RF-NARR-LADDER-01: where the published body came from. */
    quality: NarrativeQuality;
}
/** Pure: the locale-aware prompt (RF-IO-09). Exported for tests. */
export declare function buildSituationPrompt(evidence: SituationEvidence, locale?: LocaleId): string;
export declare function sanitizeSituation(raw: string | undefined | null): string;
/** Pure: strip fences/control chars, trim, cap, and run sanitizeSituation. */
export declare function normalizeSituation(raw: string | undefined | null): string;
/** Publish the situation record for the current project (atomic replace, 0600 file). */
export declare function writeSituation(projectRoot: string, state: SituationState): void;
/**
 * Capture the environment interpretation. `llmQuery` is the per-turn RLM bridge (undefined when the
 * host has no model — graceful degradation, mirroring context.ts).
 */
export declare function generateSituation(evidence: SituationEvidence, llmQuery: ((prompt: string) => Promise<string>) | undefined, locale?: LocaleId): Promise<SituationResult>;
