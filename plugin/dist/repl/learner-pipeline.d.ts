import { type NarrativeDeadline } from "./narrative-deadline.js";
import { type AgentContextState, type PreviousContext } from "./context.js";
import type { SituationResult } from "./situation.js";
import { type ReflectionStageA } from "./reflection-stages.js";
import { type LearningSectionDecision } from "./learning-status.js";
import { type LearnerTurnChannel } from "./learner-channel.js";
import { type LocaleId } from "../i18n/index.js";
/** RF-JR-93 / RF-LP-93 + D25: backends served by this shared pipeline (all six REPLs). */
export type LearnerPipelineLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/** Structural subset of the pi turn context these hooks need. */
export interface LearnerPipelineContext {
    cwd?: string;
    sessionManager?: {
        getSessionId?: () => unknown;
    };
    modelRegistry?: unknown;
    model?: unknown;
}
export interface LearnerPipelineInput {
    projectRoot: string;
    language: LearnerPipelineLanguage;
    code: string;
    /** RF-1115: what was executed — a script (default) or a tool call (tool-call payload). */
    actionKind?: "script" | "tool";
    ok: boolean;
    error?: string;
    durationMs: number;
    rawOutput: string;
    stateKeys: string[];
    prevStateKeys?: string[];
    /** Session return values rendered after the output (`=> v` lines). Defaults to []. */
    returns?: string[];
    dumpOk: boolean;
    ctx: LearnerPipelineContext;
    signal?: AbortSignal;
    /** D33: turn-entry timestamp (Date.now() at the top of the backend execute()).
     * Anchors the 15 s ceiling and the host-call budget. Defaults to pipeline start. */
    turnEntryMs?: number;
    /** D28: environment body for [SITUATION]. Blank/omitted => no situation call. */
    envBody?: string;
    /** D33: configured narrative total (default: narrativeTotalMs() from env). */
    narrativeTotalMs?: number;
    /** Injectable clock (default: Date.now). Tests pin it. */
    now?: () => number;
    /** Injectable timers (default: real setTimeout/clearTimeout). Tests pin them. */
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
    /** Test seam: direct sub-LLM query. Production leaves it undefined (built from ctx).
     *  RF-NARR-ACCT-01: the seam accepts the phase so the journal can name the
     *  phase of every sub-call, exactly as the production path does. RF-NARR-OVERLAP-03:
     *  the opts also carry the caller's abort signal so a seam can honor it. */
    llmQuery?: (prompt: string, opts?: {
        maxTokens?: number;
        phase?: string;
        signal?: AbortSignal;
        leaseMs?: number;
        rejectTruncated?: boolean;
    }) => Promise<string>;
    /** RF-2015: backend-resolved learner interpreter (py passes its kernel python). */
    learnerPython?: LearnerPythonOptions;
    /** Test seam for the recommendations refresh channel (production resolves one). */
    recommendChannel?: LearnerTurnChannel;
    /**
     * RF-2015 test seam: inject the interpreter resolver instead of the internal
     * probe chain. Only honored on the thunk branch (`learnerPython` unset and no
     * fresh situation); otherwise `runLearnerPipeline` short-circuits and leaves
     * this undefined — existing behavior preserved.
     */
    resolvePython?: (signal: AbortSignal) => Promise<LearnerPythonOptions>;
    /** Language-specific read of `AGENT_STATE.context` (base64 JSON frame). */
    readContext: () => Promise<PreviousContext | null>;
    /** Language-specific write of `AGENT_STATE.context`. */
    writeContext: (state: AgentContextState) => Promise<void>;
    /**
     * RF-NARR-OVERLAP-01: the pre-script narrative (situation + reflection stage
     * A) started by the tool layer BEFORE the script ran. Present on the
     * production turn; direct callers (tests) omit it and get the legacy
     * post-script orchestration unchanged.
     */
    preNarrative?: PreScriptNarrative;
}
/**
 * RF-NARR-OVERLAP-01: the handle the tool layer obtains BEFORE the script runs.
 * Carries the turn-anchored deadline, the shared bounded query, the pre-started
 * situation and stage A tasks, and the caller's abort signal.
 */
export interface PreScriptNarrative {
    deadline: NarrativeDeadline;
    /** The bounded narrative query shared with the post-script phases. */
    llmQuery?: (prompt: string, opts?: {
        maxTokens?: number;
        phase?: string;
        signal?: AbortSignal;
        leaseMs?: number;
        rejectTruncated?: boolean;
    }) => Promise<string>;
    signal?: AbortSignal;
    uiLocale?: LocaleId;
    learningActive: boolean;
    reflectionActive: boolean;
    effectiveBudgetMs: number;
    /** RF-NARR-POOL-04: anchors of the FRESH post-script pool (turn entry, ceiling, configured). */
    turnEntryMs: number;
    /** D8: when the narrative STARTED (pre-script) — script time is EXCLUDED from the fresh pool. */
    narrativeStartMs: number;
    /** D8: the pre-script wall the fresh pool may at most be credited. */
    preScriptMaxCapMs: number;
    /** M3: the turn these narrative artifacts belong to. */
    turnId?: string;
    ceilingMs?: number;
    configuredMs: number;
    journalPath: string;
    situationTask?: Promise<SituationResult>;
    stageATask?: Promise<ReflectionStageA>;
}
/**
 * RF-NARR-OVERLAP-01: start the pre-script narrative — the [SITUATION] capture
 * (context of turn N-1 read from DISK + the script, never the output) and the
 * [REFLECTION] stage A prose (from [INPUT] only) — BOTH in parallel with the
 * script that is about to run. Returns immediately; the caller forwards the
 * handle into the backend, whose pipeline awaits the tasks post-script.
 */
export declare function startPreScriptNarrative(input: {
    projectRoot: string;
    language: LearnerPipelineLanguage;
    code: string;
    ctx: LearnerPipelineContext;
    turnEntryMs?: number;
    /** The turn ceiling (60 000 unlabelled, the grant labelled). */
    ceilingMs?: number;
    envBody?: string;
    actionKind?: "script" | "tool";
    narrativeTotalMs?: number;
    /** M3: the turn id for the journal attribution. */
    turnId?: string;
    signal?: AbortSignal;
    llmQuery?: (prompt: string, opts?: {
        maxTokens?: number;
        phase?: string;
        signal?: AbortSignal;
        leaseMs?: number;
        rejectTruncated?: boolean;
    }) => Promise<string>;
    now?: () => number;
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
}): Promise<PreScriptNarrative>;
export interface LearnerPipelineResult {
    contextSection?: string;
    contextGeneral?: string;
    situationSection?: string;
    recommendedActionsSection?: string;
    learningSections: LearningSectionDecision;
    /** Formatted [REFLECTION] body (includes the [reinforcement] score line).
     *  Undefined when the reflection is disabled for this project (§5.4) — the
     *  envelope then renders NO [REFLECTION] section at all. */
    reflection?: string;
    /** Turn output formatted exactly as the envelope [OUTPUT] must show it. */
    turnOutput: string;
    learningActive: boolean;
    learnerPython: LearnerPythonOptions;
    /** Fresh situation text produced this turn, or undefined when none was (D28). */
    situationFresh?: string;
    /** D33: effective narrative budget actually enforced (adaptive). */
    narrativeBudgetMs: number;
}
/** D30: superseded by D50 — the refresh no longer runs under an awaited
 * narrative cap (it runs as a tracked background job with its own budget).
 * Kept exported: existing tests import the value. */
export declare const RECOMMEND_CAP_MS = 1000;
/**
 * RNF-SF-01: the [REFLECTION] phase has its OWN cap. The sub-LLM call is bounded
 * by it (and by the shared deadline), so the agent never waits longer than this
 * for the reflection — the user budget is 20 s at most for the whole section.
 *
 * RF-NARR-LAT-01 (2026-11-08): the cap was 12 s while the journal shows the
 * reflection call taking 12.3-14.5 s on the reference host (provider floor ~5 s
 * per call). A window smaller than the work dropped the analysis on nearly every
 * turn. 16 s clears the measured latency and still fits the 20 s user contract.
 */
export declare const REFLECTION_PHASE_CAP_MS = 16000;
/**
 * RF-NARR-POOL-01: the [SITUATION] phase gets a reserved slice of the shared
 * window. The context chain is SEQUENTIAL (specific -> merge) and the situation
 * runs behind it, so a chain that spends the whole window leaves the situation
 * with nothing to run on: it is rejected before the call starts
 * ("NARRATIVE_DEADLINE_EXCEEDED: situation.query").
 */
export declare const SITUATION_PHASE_CAP_MS = 8000;
/**
 * RF-NARR-POOL-03: the context chain only ever gets the window the situation
 * phase does not need. Derived from the window that is actually available, so
 * it can never be a constant that outgrows the pool.
 *
 * The chain must always be able to START: the window is burned by the call
 * that RUNS, never by a call that is refused before it starts. A zero budget
 * would freeze the pipeline on a phase that never runs.
 */
export declare function contextChainBudgetMs(windowMs: number): number;
/**
 * RF-NARR-LADDER-04: the ladder leases of the SPLIT phases (I3b). The
 * pre-script stage A and the situation overlap the script (their lease is
 * script time); the post-script stage B keeps a reserved slice so the context
 * chain can never starve the verdict that feeds the learning tuples.
 *
 * RF-NARR-SIT-01 (amended 2026-11-11 pass 3, owner instruction): the situation
 * lease must pay the MEASURED situation answer window. The production
 * composition passes no providerKey, so the narrative gate is inert and the
 * situation call is on the wire from turn entry; a 10 s lease fired while the
 * ~10.5-14.5 s answer was still generating and refused the section on nearly
 * every real turn — the same lease-vs-latency defect the reflection already
 * had (RF-NARR-PROSE-01). 25 s is the pre-regression value that paid it.
 */
export declare const STAGE_A_LEASE_MS = 26000;
export declare const STAGE_B_LEASE_MS = 20000;
export declare const SITUATION_LADDER_LEASE_MS = 25000;
/**
 * D8/M-fix: the [CONTEXT] chain phase cap — the chain is the only sequential
 * part of the narrative and can never take more than this slice of the pool.
 */
export declare const CONTEXT_PHASE_CAP_MS = 12000;
/**
 * RF-NARR-LADDER-08 / RF-NARR-TRUNC-05: the ladder policy a bounded narrative
 * call carries — its phase lease (the rungs derive from it) and, for the
 * [REFLECTION] only, the rule that a length-truncated body is a failed rung.
 */
/**
 * RF-3126 / RF-3125: the narrative uses ONLY the model pi selected for the main agent (polyrepl is
 * model-agnostic and defines no backups); that model is also the key of its adaptive concurrency gate.
 */
export declare function narrativeModelOptions(ctx: LearnerPipelineContext | undefined): {
    model?: string;
    providerKey?: string;
    adaptiveGate: true;
};
export declare function ladderPolicy(phase: string, leaseMs: number | undefined): {
    leaseMs?: number;
    rejectTruncated?: boolean;
};
/**
 * The post-script chain budget of the OVERLAP layout: the window minus the
 * stage B reserve (the verdict has priority — RF-NARR-PAIR-01).
 */
export declare function postChainBudgetMs(windowMs: number): number;
/**
 * RF-NARR-LAT-04: per-phase OUTPUT-token budgets. The provider answers with
 * 2500-3600 tokens (~180 tok/s measured) when the budget is unset — about 20 s,
 * the whole shared pool for ONE call, which starved every later phase.
 * 400 tokens ~= 1300 chars fits CONTEXT_CAP (1500); 900 leaves room for the
 * normalized reflection body under ANALYSIS_CAP (4000).
 */
export declare const CONTEXT_MAX_TOKENS: number;
export declare const SITUATION_MAX_TOKENS: number;
export declare const REFLECTION_MAX_TOKENS: number;
/** Backend-resolved learner-CLI interpreter (RF-2015: the one carrying the learning deps). */
export interface LearnerPythonOptions {
    pythonBin?: string;
    argvPrefix?: string[];
}
/** Test isolation helper — forget the per-session turn counters and background recommend tracking. */
/** RF-3123: the bounded stage A prose cache (process lifetime, keyed by project+backend+locale+script). */
export declare const STAGE_A_CACHE_MAX = 64;
export declare function resetLearnerPipelineForTests(): void;
/**
 * Phase 1: run the [CONTEXT]/[SITUATION]/[RECOMMENDED_ACTIONS]/[LEARNING]
 * pipelines and generate the [REFLECTION], using the sub-LLM (RLM) when the
 * host provides a model.
 *
 * D25 orchestration graph (one shared non-resetting deadline per turn):
 *   [CONTEXT] specific -> general -> ([SITUATION] -> [RECOMMENDED_ACTIONS])
 *   IN PARALLEL WITH [REFLECTION] (+ Jev scoring inside the reflection branch).
 * D33: the budget is adaptive — effective = min(configured, max(0,
 * ceiling - elapsed - reserve)) with the 60 000 ms turn ceiling (or the labelled
 * grant) and the PRE-2 reserve; 0 means immediate fallback.
 * RF-NARR-POOL-04: with a pre-script handle the post-script pool is built FRESH at
 * script end from the same formula; the pre-script tasks keep the turn-entry pool.
 * Every state write is guarded against a post-expiry write; every failure
 * degrades to the documented fallback instead of throwing.
 */
export declare function runLearnerPipeline(input: LearnerPipelineInput): Promise<LearnerPipelineResult>;
export interface LearnerTurnRecordInput {
    projectRoot: string;
    language: LearnerPipelineLanguage;
    code: string;
    /** RF-1115: what was executed — a script (default) or a tool call (tool-call payload). */
    actionKind?: "script" | "tool";
    ok: boolean;
    error?: string;
    durationMs: number;
    rawOutput: string;
    envelope: string;
    reflection?: string;
    contextGeneral?: string;
    situationSection?: string;
    learningActive: boolean;
    /** RF-LEARN-WARM-02: cooperative cancellation for the warm learner request. */
    signal?: AbortSignal;
    learnerPython: {
        pythonBin?: string;
        argvPrefix?: string[];
    };
    dumpOk: boolean;
    ctx: LearnerPipelineContext;
    /** RF-SEAM-17: whether the helper catalog was rendered this turn (telemetry `index_rendered`). Default false. */
    indexRendered?: boolean;
    /** RF-SEAM-17: backend-specific fields for the journal `turn` event (Python's capability fingerprint). Standard fields win. */
    turnEvent?: Record<string, unknown>;
}
export declare function recordLearnerTurn(input: LearnerTurnRecordInput): Promise<void>;
