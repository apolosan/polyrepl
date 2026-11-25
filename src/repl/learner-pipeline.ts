// src/repl/learner-pipeline.ts
//
// RF-JR-93 / RF-LP-93: the unsupervised-learning + JEV pipeline for the Julia
// and SBCL backends.
//
// Lua, Python and JavaScript each had their own copy of this flow; Julia and
// SBCL had NONE, so `/polyrepl learning on` had
// no effect on those turns: no [LEARNING], no [SITUATION], no
// [RECOMMENDED_ACTIONS], no [REFLECTION], no telemetry, no (environment,
// action, score) pair and no JEV [reinforcement]. This module ports the jsrepl
// surface once and both tools call it, so the behavior is identical.
//
// Two phases because the envelope is built by the tool between them:
//   1. `runLearnerPipeline`  → context/situation/recommendations/learning
//      sections + the formatted reflection (it may write AGENT_STATE.context).
//   2. `recordLearnerTurn`   → (env, action, score) pair + telemetry +
//      detached consolidation + the journal `turn` event, once the envelope
//      (and therefore the [reinforcement] score) exists.
//
// Every step degrades gracefully: a missing sub-LLM, a missing learner CLI or
// a missing JEV channel NEVER breaks a turn (the tools still return the
// envelope).

import { buildSessionRlm, narrativeQueryFor } from "./rlm-wiring.js";
import { anySignal } from "./abort-signals.js";
import {
  createNarrativeDeadline,
  narrativeEffectiveBudgetMs,
  narrativeTotalMs,
  NarrativeDeadlineExceededError,
  type NarrativeDeadline,
  type NarrativeDeadlineRejection,
} from "./narrative-deadline.js";
import {
  generateContext,
  type AgentContextState,
  type PreviousContext,
} from "./context.js";
import { generateSituation, writeSituation, SITUATION_EMPTY_ENV_NOTICE } from "./situation.js";
import type { SituationResult } from "./situation.js";
import { readLastGeneral, writeLastGeneral } from "./learning-context-store.js";
import {
  generateReflectionStageA,
  generateReflectionStageB,
  mergeReflectionStages,
  type ReflectionStageA,
} from "./reflection-stages.js";
import {
  NARRATIVE_ANSWER_TOKENS,
  NARRATIVE_THINKING_TOKENS,
  narrativeCeiling,
} from "./narrative-budget.js";
import {
  learningSectionsFor,
  readLearningState,
  type LearningSectionDecision,
} from "./learning-status.js";
import { recallLearningActive, recallLearningTopK } from "./learning-flag.js";
import { takeProactiveProposal, withProactiveProposal } from "./learning-proactive.js";
import { recallReflectionActive } from "./reflection-flag.js";
import { generateReflection, formatReflection, type ReflectionResult } from "./reflection.js";
import type { NarrativeDegradationCause } from "./degradation-cause.js";
import { learnerChannelFor, type LearnerTurnChannel } from "./learner-channel.js";
import { learnerCliOptionsFor } from "./learner-python.js";
import {
  actionTextForTurn,
  buildRecommendedActionsBody,
  parseReinforcementScore,
  pythonRootDir,
  resolveLearnerCommand,
  runRecommendCli,
  computeThroughputBps,
  runRecordTurnCli,
  type LearnerCliFailure,
} from "./learning-v3.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
  triggerSurfaceMark,
} from "./learning-telemetry.js";
import { createHash } from "node:crypto";
import { appendEvent, journalPathFor } from "./journal.js";
import { buildToolText, type TurnResult } from "../tools/format.js";
import { recallLocale, t, type LocaleId } from "../i18n/index.js";
import { resolveExtensionRoot } from "./extension-root.js";
import { resetLearnerChannelForTests } from "./learner-channel.js";

/** RF-JR-93 / RF-LP-93 + D25: backends served by this shared pipeline (all six REPLs). */
export type LearnerPipelineLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

/** Structural subset of the pi turn context these hooks need. */
export interface LearnerPipelineContext {
  cwd?: string;
  sessionManager?: { getSessionId?: () => unknown };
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
  llmQuery?: (
    prompt: string,
    opts?: { maxTokens?: number; phase?: string; signal?: AbortSignal; leaseMs?: number; rejectTruncated?: boolean },
  ) => Promise<string>;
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
  llmQuery?: (
    prompt: string,
    opts?: { maxTokens?: number; phase?: string; signal?: AbortSignal; leaseMs?: number; rejectTruncated?: boolean },
  ) => Promise<string>;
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

/** RF-NARR-CAP-02: journal one deadline rejection with its phase and timing. */
function journalDeadlineRejection(journalPath: string): (r: NarrativeDeadlineRejection) => void {
  return (r) =>
    appendEvent(journalPath, {
      event: "narrative_deadline",
      phase: r.phase,
      aborted_by: r.abortedBy,
      remainingMs: r.remainingMs,
      elapsedMs: r.elapsedMs,
    });
}

/**
 * RF-NARR-OVERLAP-01: start the pre-script narrative — the [SITUATION] capture
 * (context of turn N-1 read from DISK + the script, never the output) and the
 * [REFLECTION] stage A prose (from [INPUT] only) — BOTH in parallel with the
 * script that is about to run. Returns immediately; the caller forwards the
 * handle into the backend, whose pipeline awaits the tasks post-script.
 */
export async function startPreScriptNarrative(input: {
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
  llmQuery?: (
    prompt: string,
    opts?: { maxTokens?: number; phase?: string; signal?: AbortSignal; leaseMs?: number; rejectTruncated?: boolean },
  ) => Promise<string>;
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}): Promise<PreScriptNarrative> {
  const journalPath = journalPathFor(input.projectRoot);
  const now = input.now ?? Date.now;
  const setTimeoutFn = input.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutFn =
    input.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const turnEntryMs = input.turnEntryMs ?? now();
  const configured = input.narrativeTotalMs ?? narrativeTotalMs();
  const effective = narrativeEffectiveBudgetMs(configured, now() - turnEntryMs, input.ceilingMs);
  // D8: the anchors the fresh post-script pool reads — narrative start (the
  // script's wall is EXCLUDED) and the pre-script wall credit cap (the largest
  // pre-script phase lease).
  const narrativeStartMs = now();
  const preScriptMaxCapMs = Math.max(STAGE_A_LEASE_MS, SITUATION_LADDER_LEASE_MS);
  const deadline = createNarrativeDeadline({
    totalMs: effective,
    now,
    setTimeoutFn,
    clearTimeoutFn,
    // M2: a fn that resolves after the cap settled is REFUSED-LATE — the
    // journal learns the answer existed but was never published.
    onLate: (info) =>
      appendEvent(journalPath, {
        event: "narrative_publish",
        phase: info.phase,
        section:
          info.phase === "reflection.query"
            ? "reflection"
            : info.phase === "situation.query"
              ? "situation"
              : "context",
        decision: "refused-late",
        elapsedMs: info.elapsedMs,
        ts: now(),
      }),
    onReject: journalDeadlineRejection(journalPath),
  });
  // RF-NMCP-024/025: the same tool-less + deadline-bounded query as the pipeline.
  const rlm = input.llmQuery ? null : buildSessionRlm(input.ctx ?? {}, input.projectRoot);
  const rawBase =
    input.llmQuery ??
    narrativeQueryFor(rlm, input.signal, deadline, {
      thinkingBudgetTokens: NARRATIVE_THINKING_TOKENS,
      ...narrativeModelOptions(input.ctx),
    });
  const boundedQuery = (
    phase: string,
    capMs?: number,
    maxTokens?: number,
  ): ((prompt: string) => Promise<string>) | undefined =>
    rawBase
      ? (prompt: string) =>
          deadline.run(
            phase,
            (callSignal) =>
              rawBase(prompt, {
                ...(maxTokens === undefined ? {} : { maxTokens }),
                phase,
                ...ladderPolicy(phase, capMs),
                // RF-NARR-OVERLAP-03: the caller's abort signal rides the
                // pre-script calls too — a cancelled turn stops paying.
                // RF-NARR-CAP-01: so does the per-call signal (the phase cap).
                signal: anySignal([input.signal, callSignal]),
              }),
            capMs,
          )
      : undefined;
  const uiLocale = recallLocale(input.projectRoot);
  const learningActive = recallLearningActive(input.projectRoot);
  const reflectionActive = recallReflectionActive(input.projectRoot);
  // RF-NARR-OVERLAP-01: the ctx of turn N-1 comes from DISK (never a REPL
  // round-trip); turn 0 reads null and the situation carries the script only.
  const prevGeneral = readLastGeneral(input.projectRoot);
  const envText = (input.envBody ?? "").trim();
  const hasScript = (input.code ?? "").trim() !== "";
  let situationTask: Promise<SituationResult> | undefined;
  if (learningActive && boundedQuery !== undefined && (prevGeneral !== null || envText !== "" || hasScript)) {
    situationTask = generateSituation(
      {
        envBody: envText,
        script: input.code,
        language: input.language,
        ...(prevGeneral !== null ? { contextGeneral: prevGeneral.general } : {}),
      },
      boundedQuery("situation.query", SITUATION_LADDER_LEASE_MS, SITUATION_MAX_TOKENS),
      uiLocale,
    );
  }
  let stageATask: Promise<ReflectionStageA> | undefined;
  // RF-3123: stage A reads the script only — an identical script reuses its model prose.
  const cacheKey = createHash("sha256")
    .update([input.projectRoot, input.language, uiLocale, input.actionKind ?? "script", input.code].join("\u0000"))
    .digest("hex");
  const cachedStageA = reflectionActive ? stageACache.get(cacheKey) : undefined;
  if (cachedStageA !== undefined) {
    stageACache.delete(cacheKey); // LRU refresh
    stageACache.set(cacheKey, cachedStageA);
    stageATask = Promise.resolve({ ...cachedStageA, cached: true });
  } else if (reflectionActive && boundedQuery !== undefined) {
    // Stage A reads [INPUT] ONLY — the post-execution evidence fields are
    // placeholders the prompt never reads.
    stageATask = generateReflectionStageA(
      {
        input: input.code,
        output: "",
        ok: true,
        stateKeys: [],
        durationMs: 0,
        scriptBytes: Buffer.byteLength(input.code),
        outputBytes: 0,
        dumpOk: true,
        ...(input.actionKind !== undefined ? { actionKind: input.actionKind } : {}),
      },
      boundedQuery("reflection.query", STAGE_A_LEASE_MS, REFLECTION_MAX_TOKENS),
      input.language,
      uiLocale,
    ).then((stageA) => {
      if (stageA.llmUsed) {
        stageACache.set(cacheKey, stageA);
        while (stageACache.size > STAGE_A_CACHE_MAX) stageACache.delete(stageACache.keys().next().value!);
      }
      return stageA;
    });
  }
  return {
    deadline,
    ...(rawBase !== undefined ? { llmQuery: rawBase } : {}),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    uiLocale,
    learningActive,
    reflectionActive,
    effectiveBudgetMs: effective,
    turnEntryMs,
    narrativeStartMs,
    preScriptMaxCapMs,
    ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
    ...(input.ceilingMs !== undefined ? { ceilingMs: input.ceilingMs } : {}),
    configuredMs: configured,
    journalPath,
    ...(situationTask !== undefined ? { situationTask } : {}),
    ...(stageATask !== undefined ? { stageATask } : {}),
  };
}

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

/** Extension root resolved once (jsrepl parity: the learner CLI is a Python module). */
let extensionRootPathCache: string | null = null;
function extensionRootPath(): string {
  if (extensionRootPathCache === null) extensionRootPathCache = resolveExtensionRoot();
  return extensionRootPathCache;
}

/** Per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();

/** D30: superseded by D50 — the refresh no longer runs under an awaited
 * narrative cap (it runs as a tracked background job with its own budget).
 * Kept exported: existing tests import the value. */
export const RECOMMEND_CAP_MS = 1_000;
/**
 * D50: independent budget for the background recommend. It is deliberately NOT
 * the narrative budget: the crossing turn legitimately runs ~10 s of local
 * AE + clustering work, so the shared 1 s narrative cap must never apply.
 */
const RECOMMEND_BACKGROUND_BUDGET_MS = 30_000;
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
export const REFLECTION_PHASE_CAP_MS = 16_000;
/**
 * RF-NARR-POOL-01: the [SITUATION] phase gets a reserved slice of the shared
 * window. The context chain is SEQUENTIAL (specific -> merge) and the situation
 * runs behind it, so a chain that spends the whole window leaves the situation
 * with nothing to run on: it is rejected before the call starts
 * ("NARRATIVE_DEADLINE_EXCEEDED: situation.query").
 */
export const SITUATION_PHASE_CAP_MS = 8_000;
/**
 * RF-NARR-POOL-03: the context chain only ever gets the window the situation
 * phase does not need. Derived from the window that is actually available, so
 * it can never be a constant that outgrows the pool.
 *
 * The chain must always be able to START: the window is burned by the call
 * that RUNS, never by a call that is refused before it starts. A zero budget
 * would freeze the pipeline on a phase that never runs.
 */
export function contextChainBudgetMs(windowMs: number): number {
  const reserve = Math.min(SITUATION_PHASE_CAP_MS, Math.max(0, windowMs - 1));
  return Math.max(0, windowMs - reserve);
}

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
export const STAGE_A_LEASE_MS = 26_000;
// RF-3114 (owner decision D1, 2026-11-16): 8 s aborted real verdicts (3 on 2026-11-16).
export const STAGE_B_LEASE_MS = 20_000;
export const SITUATION_LADDER_LEASE_MS = 25_000;
/**
 * D8/M-fix: the [CONTEXT] chain phase cap — the chain is the only sequential
 * part of the narrative and can never take more than this slice of the pool.
 */
export const CONTEXT_PHASE_CAP_MS = 12_000;
/** D8: the render reserve the fresh pool keeps for the envelope render. */
export const NARRATIVE_RENDER_RESERVE_MS = 2_000;

/**
 * RF-NARR-LADDER-08 / RF-NARR-TRUNC-05: the ladder policy a bounded narrative
 * call carries — its phase lease (the rungs derive from it) and, for the
 * [REFLECTION] only, the rule that a length-truncated body is a failed rung.
 */
/**
 * RF-3126 / RF-3125: the narrative uses ONLY the model pi selected for the main agent (polyrepl is
 * model-agnostic and defines no backups); that model is also the key of its adaptive concurrency gate.
 */
export function narrativeModelOptions(
  ctx: LearnerPipelineContext | undefined,
): { model?: string; providerKey?: string; adaptiveGate: true } {
  const c = (ctx ?? {}) as { model?: { provider?: unknown; id?: unknown } };
  const key = typeof c.model?.id === "string" ? `${String(c.model.provider)}/${c.model.id}` : undefined;
  return { ...(key !== undefined ? { model: key, providerKey: key } : {}), adaptiveGate: true };
}

export function ladderPolicy(
  phase: string,
  leaseMs: number | undefined,
): { leaseMs?: number; rejectTruncated?: boolean } {
  return {
    ...(leaseMs !== undefined && Number.isFinite(leaseMs) && leaseMs > 0 ? { leaseMs } : {}),
    ...(phase === "reflection.query" ? { rejectTruncated: true } : {}),
  };
}

/**
 * The post-script chain budget of the OVERLAP layout: the window minus the
 * stage B reserve (the verdict has priority — RF-NARR-PAIR-01).
 */
export function postChainBudgetMs(windowMs: number): number {
  return Math.max(0, windowMs - Math.min(STAGE_B_LEASE_MS, windowMs));
}
/**
 * RF-NARR-LAT-04: per-phase OUTPUT-token budgets. The provider answers with
 * 2500-3600 tokens (~180 tok/s measured) when the budget is unset — about 20 s,
 * the whole shared pool for ONE call, which starved every later phase.
 * 400 tokens ~= 1300 chars fits CONTEXT_CAP (1500); 900 leaves room for the
 * normalized reflection body under ANALYSIS_CAP (4000).
 */
export const CONTEXT_MAX_TOKENS = narrativeCeiling(NARRATIVE_ANSWER_TOKENS.context);
export const SITUATION_MAX_TOKENS = narrativeCeiling(NARRATIVE_ANSWER_TOKENS.situation);
export const REFLECTION_MAX_TOKENS = narrativeCeiling(NARRATIVE_ANSWER_TOKENS.reflection);

/**
 * D50: single-flight background-recommend tracking, per project root. The job is
 * fire-and-track: the turn never awaits it, and a new request while one is in flight
 * is dropped (coalesced), never queued behind abandoned work.
 *
 * One record per root replaces the four parallel maps this module used to keep
 * (promise, channel, abort, signature): they were always written and cleared
 * together, so separate containers only invited them to drift apart.
 */
interface BackgroundJob {
  /** The in-flight run, present only while the worker is working. */
  promise?: Promise<void>;
  /** The live learner channel, so a reset can dispose it (kills the worker). */
  channel?: LearnerTurnChannel;
  /** Abort handle: aborting POISONS the channel, the only way to stop the writer
   *  before a teardown removes the project root (ENOTEMPTY). */
  abort?: AbortController;
  /** RF-NARR-RES-05b: the rendered environment signature of the last kick. */
  signature?: string;
  /**
   * RF-NARR-RES-05 (ruling: option b): whether that last payload was a DEGRADED
   * deterministic fallback. A degraded section renders the same text every turn, so
   * the signature alone would freeze the refresh for as long as the provider fails.
   */
  degraded?: boolean;
}

const backgroundJobs = new Map<string, BackgroundJob>();

function backgroundJobFor(projectRoot: string): BackgroundJob {
  const existing = backgroundJobs.get(projectRoot);
  if (existing !== undefined) return existing;
  const created: BackgroundJob = {};
  backgroundJobs.set(projectRoot, created);
  return created;
}

/** Backend-resolved learner-CLI interpreter (RF-2015: the one carrying the learning deps). */
export interface LearnerPythonOptions {
  pythonBin?: string;
  argvPrefix?: string[];
}

/** Test isolation helper — forget the per-session turn counters and background recommend tracking. */
/** RF-3123: the bounded stage A prose cache (process lifetime, keyed by project+backend+locale+script). */
export const STAGE_A_CACHE_MAX = 64;
const stageACache = new Map<string, ReflectionStageA>();

export function resetLearnerPipelineForTests(): void {
  stageACache.clear();
  learningTurnCounters.clear();
  for (const job of backgroundJobs.values()) {
    try {
      job.abort?.abort();
    } catch {
      /* already aborted */
    }
    // Every POOLED learner channel (recommend AND record lanes) owns a worker that
    // writes into the project root; disposing them kills those workers, so no
    // background process can recreate .agent while a test removes the tmpdir.
    try {
      job.channel?.dispose?.();
    } catch {
      /* already gone */
    }
  }
  backgroundJobs.clear();
  resetLearnerChannelForTests();
}

/**
 * D50: start one tracked background recommend for this root, or drop the
 * request when one is already in flight (coalesce, never queue). The worker
 * runs on a dedicated lane channel, so it can never block — or be blocked
 * by — the record-turn path. Returns true when a run actually started.
 */
function kickBackgroundRecommend(opts: {
  projectRoot: string;
  envText: string;
  topK: number | undefined;
  pythonBin?: string;
  argvPrefix?: string[];
  channel?: LearnerTurnChannel;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * RF-2015 resolution OFF the turn's critical path: when the caller supplies a
   * Python there is nothing to resolve (the thunk is omitted); otherwise the
   * resolution is AWAITED INSIDE the tracked background job — one per root,
   * abort-bound — so a turn never waits for the interpreter probe chain
   * (PythonBackend.discover spawns uv probes; under the MCP harness HOME is
   * the tmp project root, so an on-turn probe hung the turn 30 s and left the
   * uv child writing into the tmpdir at teardown — the MCP-regression ENOTEMPTY).
   */
  resolvePython?: (signal: AbortSignal) => Promise<LearnerPythonOptions>;
  onError: (info: LearnerCliFailure) => void;
}): boolean {
  const { projectRoot } = opts;
  const job = backgroundJobFor(projectRoot);
  if (job.promise !== undefined) return false;
  let channel: LearnerTurnChannel | undefined;
  const abort = new AbortController();
  job.abort = abort;
  if (opts.signal) {
    if (opts.signal.aborted) abort.abort();
    else opts.signal.addEventListener("abort", () => abort.abort(), { once: true });
  }
  const run = async (): Promise<void> => {
    let reported = false;
    const reportError = (info: LearnerCliFailure): void => {
      if (reported) return;
      // Teardown guard: an aborted job unwinding into the sink would journal
      // into .agent/ while the test rmdir walks the root (ENOTEMPTY).
      if (abort.signal.aborted) return;
      reported = true;
      try {
        opts.onError(info);
      } catch {
        /* observer must never break the pool */
      }
    };
    try {
      // The resolution runs here (inside the job): an aborted job never spawns
      // a worker, and a resolution aborted mid-flight is discarded instead of
      // racing a teardown. The job's abort signal cancels the uv probe chain.
      let resolvedPython: LearnerPythonOptions | undefined;
      if (opts.resolvePython !== undefined && !abort.signal.aborted) {
        // The job's abort travels WITH the resolution: an aborted job kills its
        // in-flight uv probe child instead of leaving it running at teardown.
        resolvedPython = await opts.resolvePython(abort.signal);
      }
      if (abort.signal.aborted) return;
      const effectivePython: LearnerPythonOptions = resolvedPython
        ? {
            pythonBin: opts.pythonBin ?? resolvedPython.pythonBin,
            argvPrefix: opts.argvPrefix ?? resolvedPython.argvPrefix,
          }
        : { pythonBin: opts.pythonBin, argvPrefix: opts.argvPrefix };
      const { command, argvPrefix } = resolveLearnerCommand({
        ...(effectivePython.pythonBin !== undefined ? { pythonBin: effectivePython.pythonBin } : {}),
        ...(effectivePython.argvPrefix !== undefined ? { argvPrefix: effectivePython.argvPrefix } : {}),
      });
      let runtimeDir = "";
      try {
        runtimeDir = pythonRootDir();
      } catch {
        runtimeDir = "";
      }
      channel = opts.channel ?? learnerChannelFor({ command, argvPrefix, runtimeDir, cwd: projectRoot, lane: "recommend" });
      job.channel = channel;
      await runRecommendCli(projectRoot, opts.envText, opts.topK, {
        ...(effectivePython.pythonBin !== undefined ? { pythonBin: effectivePython.pythonBin } : {}),
        ...(effectivePython.argvPrefix !== undefined ? { argvPrefix: effectivePython.argvPrefix } : {}),
        channel,
        timeoutMs: opts.timeoutMs,
        signal: abort.signal,
        execute: () => {
          throw new Error("background recommend: no sync fallback");
        },
        onError: reportError,
      });
    } catch (err) {
      reportError({
        mode: "recommend",
        command: "learner-channel",
        reason: err instanceof Error ? err.message : String(err),
      });
      // D50: an unsettled/abandoned worker must never serve the next request:
      // drop the dedicated channel so the next run spawns fresh.
      try {
        channel?.dispose?.();
      } catch {
        /* already gone */
      }
    }
  };
  const done = run();
  job.promise = done;
  // Clearing is idempotent and safe if a reset raced the completion.
  // The trailing catch is belt-and-braces: run() is total, but a floating
  // rejection must never escape into the host (unhandled rejection).
  void done
    .finally(() => {
      if (job.promise === done) job.promise = undefined;
      if (job.abort === abort) job.abort = undefined;
    })
    .catch(() => {});
  return true;
}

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
export async function runLearnerPipeline(input: LearnerPipelineInput): Promise<LearnerPipelineResult> {
  const journalPath = journalPathFor(input.projectRoot);
  const now = input.now ?? Date.now;
  const setTimeoutFn = input.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutFn = input.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const turnEntryMs = input.turnEntryMs ?? now();
  // RF-NARR-POOL-04 (debug RC1): with a pre-script handle the post-script pool is
  // re-anchored at SCRIPT END — the time left under the turn ceiling (or the labelled
  // grant), never the remainder of a turn-entry pool a long script already drained.
  const pre = input.preNarrative;
  const configured = pre?.configuredMs ?? input.narrativeTotalMs ?? narrativeTotalMs();
  // D8 (amended): with a pre-script handle the fresh pool counts ONLY the wall
  // the narrative itself already spent pre-script — the SCRIPT wall is excluded.
  const preWall =
    pre !== undefined
      ? Math.max(0, Math.min(now() - pre.narrativeStartMs, pre.preScriptMaxCapMs))
      : 0;
  const effective =
    pre !== undefined
      ? narrativeEffectiveBudgetMs(configured, preWall, pre.ceilingMs)
      : narrativeEffectiveBudgetMs(configured, now() - turnEntryMs);
  const deadline = createNarrativeDeadline({
    totalMs: effective,
    now,
    setTimeoutFn,
    clearTimeoutFn,
    onReject: journalDeadlineRejection(journalPath),
  });
  const callerSignal = pre?.signal ?? input.signal;
  // RF-NMCP-024/025: narrative calls are tool-less + deadline-bounded.
  // The injected test seam skips the host registry; production builds it here.
  const rlm = input.llmQuery ? null : buildSessionRlm(input.ctx ?? {}, input.projectRoot);
  // RF-NARR-BUDGET-02: the narrative seam owns the reasoning budget — the
  // reasoning must never be able to consume the whole answer room.
  // RF-NARR-POOL-04: production rebuilds the query over the FRESH pool (the pre-script
  // query is bound to the turn-entry pool's signal); a test seam is reused as-is.
  const rawBase =
    input.llmQuery ??
    (rlm
      ? narrativeQueryFor(rlm, callerSignal, deadline, {
          thinkingBudgetTokens: NARRATIVE_THINKING_TOKENS,
          ...narrativeModelOptions(input.ctx),
        })
      : pre?.llmQuery);
  // Per-phase bound: every narrative sub-call runs under the shared deadline,
  // which rejects before the call starts once expired (production queries are
  // additionally self-bounding; the double enforcement is idempotent).
  // RNF-SF-01: a phase may carry its OWN cap: the reflection can never hold the
  // turn longer than REFLECTION_PHASE_CAP_MS, whatever the shared budget says.
  // RF-NARR-LAT-04: every narrative phase carries its own OUTPUT-token budget.
  const boundedQuery = (
    phase: string,
    capMs?: number,
    maxTokens?: number,
  ): ((prompt: string) => Promise<string>) | undefined =>
    rawBase
      ? (prompt: string) => {
          if (deadline.expired() || callerSignal?.aborted === true) {
            // RF-NARR-OVERLAP-03 / RF-NARR-LADDER-03: a cancelled turn never
            // pays for another call — rejected BEFORE it starts.
            return Promise.reject(new NarrativeDeadlineExceededError(phase));
          }
          return deadline.run(
            phase,
            (runSignal) =>
              rawBase(prompt, {
                ...(maxTokens === undefined ? {} : { maxTokens }),
                // RF-NARR-ACCT-01: name the phase so the journal can attribute
                // every sub-call to the phase that made it.
                phase,
                ...ladderPolicy(phase, capMs),
                // RF-NARR-OVERLAP-03: the caller's abort signal rides every
                // call (a seam may honor it; production combines it earlier).
                // RF-NARR-CAP-01: joined with the per-call signal (the phase cap).
                signal: anySignal([callerSignal, runSignal]),
              }),
            capMs,
          );
        }
      : undefined;
  // The [CONTEXT] chain keeps its own budget: the specific/merge bodies are the
  // ones that used to run to 14 KB and consume the shared pool.
  // RF-NARR-POOL-01: the chain is BUDGETED against the window, not free. It is
  // the only sequential part of the narrative and the [SITUATION] phase runs
  // behind it, so a chain that spends the whole window leaves the situation
  // with no window at all (the call is rejected before it starts).
  const chainBudgetMs =
    pre !== undefined ? postChainBudgetMs(effective) : contextChainBudgetMs(effective);
  const chainStart = now();
  const contextQuery =
    rawBase === undefined
      ? undefined
      : (prompt: string) => {
          const cap = Math.min(
            CONTEXT_PHASE_CAP_MS,
            Math.max(0, chainBudgetMs - (now() - chainStart)),
          );
          return deadline.run(
            "context.query",
            (runSignal) =>
              rawBase(prompt, {
                maxTokens: CONTEXT_MAX_TOKENS,
                phase: "context.query",
                ...ladderPolicy("context.query", cap),
                // RF-NARR-OVERLAP-03: the caller's abort signal rides the
                // chain calls too — a cancelled turn stops paying.
                signal: anySignal([callerSignal, runSignal]),
              }),
            cap,
          );
        };
  const learningActive = recallLearningActive(input.projectRoot);
  const { card: learningCard } = readLearningState(input.projectRoot);
  // RF-CONF-13 (RF-751 parity): the proposal is taken once per session from the card, marked
  // surfaced (detached) and rendered inside [LEARNING] — exactly as luarepl/pyrepl/jsrepl do.
  const proactiveProposal = takeProactiveProposal(learningCard, { active: learningActive });
  if (proactiveProposal) {
    const requested = triggerSurfaceMark({
      projectRoot: input.projectRoot,
      extensionRoot: extensionRootPath(),
      signature: proactiveProposal.sig,
    });
    appendEvent(journalPath, {
      event: "proactive_surfaced",
      outcome: requested ? "requested" : "unavailable",
      sig: proactiveProposal.sig,
      source: "ts",
    });
  }
  const uiLocale = recallLocale(input.projectRoot);
  const turnResult: TurnResult = input.ok
    ? { ok: true, output: input.rawOutput, returns: input.returns ?? [] }
    : { ok: false, output: input.rawOutput, error: input.error ?? "unknown" };
  const turnOutput = buildToolText(turnResult, null);

  // channel is created (idempotent; never breaks the turn on credential I/O).
  try {
  } catch {
    /* never break the turn on credential I/O */
  }

  // D25 branch A — [CONTEXT] chain (specific -> general). Never throws:
  // generateContext degrades internally and the write is expiry-guarded.
  // M6: the degraded [CONTEXT] section names EXACTLY ONE typed cause.
  let contextCause: NarrativeDegradationCause | undefined;
  const contextChain = (async () => {
    let prevCtx: PreviousContext | null = null;
    try {
      prevCtx = await input.readContext();
    } catch {
      prevCtx = null;
    }
    const contextResult = await generateContext(
      {
        input: input.code,
        output: turnOutput,
        ok: input.ok,
        ...(input.ok ? {} : { error: input.error ?? "unknown" }),
        durationMs: input.durationMs,
      },
      prevCtx,
      contextQuery,
      undefined,
      input.language,
      uiLocale,
      deadline,
    );
    // M6: a degraded [CONTEXT] (no LLM body) names its ONE cause — budget when
    // the deadline is gone, provider otherwise.
    if (!contextResult.llmUsed) {
      contextCause = deadline.expired() ? "budget" : "provider";
    }
    if (contextResult.state) {
      if (!deadline.expired()) {
        try {
          await input.writeContext(contextResult.state);
        } catch (err) {
          appendEvent(journalPath, {
            event: "context_write_failed",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        appendEvent(journalPath, { event: "context_write_skipped", reason: "narrative budget exceeded" });
      }
    }
    appendEvent(journalPath, {
      event: "context",
      merged: contextResult.merged,
      llmUsed: contextResult.llmUsed,
      ...(contextResult.notice ? { notice: contextResult.notice } : {}),
      ...(contextCause !== undefined ? { cause: contextCause } : {}),
    });
    appendEvent(journalPath, {
      event: "narrative_publish",
      phase: "context.query",
      section: "context",
      ...(contextCause === undefined
        ? { decision: "published" }
        : { decision: "degraded", cause: contextCause }),
      ts: now(),
    });
    return { contextResult, prevCtx };
  })();

  // D25 branch B — [REFLECTION] (+ Jev scoring inside). Starts together with
  // branch A; generateReflection never throws (fail-open notices inside).
  // RF-NARR-REG: the whole branch is SKIPPED when the reflection is disabled for
  // this project — no sub-LLM call, no Jev channel, and NO [REFLECTION] section
  // in the envelope (§5.4: absence, not an empty header).
  const reflectionActive = recallReflectionActive(input.projectRoot);
  const reflectionEvidence = {
    input: input.code,
    actionKind: input.actionKind,
    output: turnOutput,
    ok: input.ok,
    ...(input.ok ? {} : { error: input.error ?? "unknown" }),
    stateKeys: input.stateKeys,
    prevStateKeys: input.prevStateKeys,
    durationMs: input.durationMs,
    scriptBytes: Buffer.byteLength(input.code),
    outputBytes: Buffer.byteLength(input.rawOutput),
    truncated: false,
    dumpOk: input.dumpOk,
  };
  // D25 branch B — legacy single-call [REFLECTION] (direct-caller compat path;
  // the production turn supplies `preNarrative`, whose stage A already started
  // in parallel with the script).
  const reflectionTask =
    pre === undefined && reflectionActive
      ? (async (): Promise<ReflectionResult | undefined> => {
    return await generateReflection(
      reflectionEvidence,
      boundedQuery("reflection.query", REFLECTION_PHASE_CAP_MS, REFLECTION_MAX_TOKENS),
      input.language,
      uiLocale,
      // Creating the channel is lazy; the warm worker only spawns on first use.
    );
  })()
      : Promise.resolve(undefined);

  // RF-NARR-REG T1 (C2): the [SITUATION] call must not wait for the reflection.
  // The context chain resolves first (the situation needs the NEW general
  // context), then the situation runs CONCURRENTLY with the reflection — the two
  // long poles overlap instead of being summed. The reflection task was already
  // started above, so nothing is serialized.
  // D7: the stage B verdict is KICKED BEFORE the context chain is awaited — a
  // pending [CONTEXT] can never delay the [reinforcement] score.
  const stageBTask =
    pre?.stageATask !== undefined && reflectionActive
      ? generateReflectionStageB(
          reflectionEvidence,
          boundedQuery("reflection.query", STAGE_B_LEASE_MS, REFLECTION_MAX_TOKENS),
          input.language,
          uiLocale,
        )
      : undefined;
  const { contextResult, prevCtx } = await contextChain;
  const contextGeneral = contextResult.state?.general ?? prevCtx?.general;
  const contextSection = contextGeneral ?? contextResult.notice;
  // RF-NARR-OVERLAP-01: persist the new general for the NEXT turn's pre-script
  // situation (disk read at turn entry, never a REPL round-trip).
  if (contextResult.state && !deadline.expired()) {
    writeLastGeneral(input.projectRoot, contextResult.state.general, contextResult.state.turn);
  }
  // RF-NARR-SPLIT-02: the post-script [REFLECTION] — ONLY the [reinforcement]
  // verdict is processed from [INPUT] + [OUTPUT]; the prose (stage A) already
  // ran in parallel with the script.
  let reflectionCause: NarrativeDegradationCause | undefined;
  let preReflection: string | undefined;
  if (stageBTask !== undefined) {
    // The kick above guarantees `pre` and its stage A task exist here.
    const stageA = await pre!.stageATask!;
    const stageB = await stageBTask;
    const merged = mergeReflectionStages(stageA, stageB, reflectionEvidence, uiLocale, input.language);
    reflectionCause = merged.cause;
    preReflection = formatReflection(merged);
    // M2: the publish decision of the reflection section.
    appendEvent(journalPath, {
      event: "narrative_publish",
      phase: "reflection.query",
      section: "reflection",
      ...(reflectionCause === undefined
        ? { decision: "published" }
        : { decision: "degraded", cause: reflectionCause }),
      ts: now(),
    });
    // RF-3111: ONE record per turn for BOTH halves — `narrative_publish` carries one cause for the
    // whole section and cannot tell a lost verdict from a lost prose.
    appendEvent(journalPath, {
      event: "reflection_outcome",
      ...(pre?.turnId !== undefined ? { turnId: pre.turnId } : {}),
      prose: stageA.llmUsed ? "model" : "deterministic",
      ...(stageA.cached === true ? { proseCached: true } : {}),
      ...(stageA.llmUsed || stageA.cause === undefined ? {} : { proseCause: stageA.cause }),
      verdict: stageB.reinforcementLine !== undefined ? "model" : "missing",
      ...(stageB.reinforcementLine !== undefined || stageB.cause === undefined ? {} : { verdictCause: stageB.cause }),
      ts: now(),
    });
  }

  // --- [SITUATION] (learner ON only). D44: skip the call ONLY when both
  // actual inputs are empty — the environment body AND the rolling context.
  // A newly generated context already counts (never infer emptiness from
  // "first turn"); it reaches the prompt as "Rolling context so far:".
  const envText = (input.envBody ?? "").trim();
  const hasEnv = envText !== "";
  const hasContext = (contextGeneral ?? "").trim() !== "";
  let freshSituation: string | undefined;
  let situationSection: string | undefined;
  let situationDegraded = false;
  // RF-NARR-CAUSE-01: the typed cause of the degraded situation, if any.
  let situationCause: NarrativeDegradationCause | undefined;
  let situationResult: SituationResult | undefined;
  if (pre?.situationTask !== undefined) {
    // RF-NARR-OVERLAP-01: the situation already ran in parallel with the
    // script — await its pre-started task (never a new call here).
    situationResult = await pre.situationTask;
  } else if (learningActive && (hasEnv || hasContext)) {
    // RF-2003/RF-2004: the rolling context handed to [SITUATION] is the NEW
    // general (merge result) — [SITUATION] therefore follows the context chain.
    situationResult = await generateSituation(
      { envBody: envText, contextGeneral, language: input.language, ok: input.ok },
      boundedQuery("situation.query", SITUATION_PHASE_CAP_MS, SITUATION_MAX_TOKENS),
      uiLocale,
    );
  }
  if (situationResult !== undefined) {
    // RF-NARR-CAUSE-01: keep the typed cause for the [LEARNING] section.
    situationCause = situationResult.cause;
    if (situationResult.state) {
      if (!deadline.expired()) {
        freshSituation = situationResult.state.text;
        try {
          writeSituation(input.projectRoot, situationResult.state);
        } catch (err) {
          appendEvent(journalPath, {
            event: "situation_write_failed",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        appendEvent(journalPath, { event: "situation_write_skipped", reason: "narrative budget exceeded" });
      }
    }
    appendEvent(journalPath, {
      event: "situation",
      llmUsed: situationResult.llmUsed,
      ...(situationResult.cause ? { cause: situationResult.cause } : {}),
      ...(situationResult.notice ? { notice: situationResult.notice } : {}),
    });
    appendEvent(journalPath, {
      event: "narrative_publish",
      phase: "situation.query",
      section: "situation",
      ...(situationCause === undefined
        ? { decision: "published" }
        : { decision: "degraded", cause: situationCause }),
      ts: now(),
    });
    situationSection = freshSituation ?? situationResult.notice;
    // RF-NARR-REG-C8: the deterministic fallback reports `state: null` (an absent
    // sub-LLM reports `undefined`); both mean the section is NOT model-backed.
    situationDegraded = situationResult.state == null;
  } else if (learningActive) {
    situationSection = SITUATION_EMPTY_ENV_NOTICE;
    appendEvent(journalPath, { event: "situation", llmUsed: false, notice: SITUATION_EMPTY_ENV_NOTICE });
  }

  // --- [RECOMMENDED_ACTIONS] refresh (learner ON + fresh situation only).
  // D50: fire-and-track background refresh — never awaited by the turn. The
  // section shows the latest completed background run, and is omitted when
  // none completed yet (fail open instead of showing a stale or partial list).
  // A new request while one is in flight is dropped (coalesced), never queued.
  let learnerPython: LearnerPythonOptions = input.learnerPython ?? {};
  // RF-NARR-RES-05: the refresh must not depend on the sub-LLM. Gating it on a FRESH
  // situation froze the section on the same on-disk payload for ~15 turns whenever
  // the situation degraded. The rendered section (LLM text or deterministic
  // fallback) is always available while the learner is on.
  const recommendEnvText = (freshSituation ?? situationSection ?? "").trim();
  const recommendSignature = `${input.language}\u0000${recommendEnvText}`;
  const previousJob = backgroundJobs.get(input.projectRoot);
  const signatureChanged = previousJob?.signature !== recommendSignature;
  // RF-NARR-RES-05 (ruling: option b): refresh when the rendered section CHANGED or
  // when the previous payload was a DEGRADED fallback — a degraded section renders the
  // same text every turn, so the signature alone froze it while the provider failed.
  const previousDegraded = previousJob?.degraded === true;
  if (learningActive && situationSection !== undefined && (signatureChanged || previousDegraded)) {
    const job = backgroundJobFor(input.projectRoot);
    job.signature = recommendSignature;
    job.degraded = situationDegraded;
    // The learner CLI is a PYTHON module; backends without a Python session
    // resolve the interpreter that carries the learning deps (RF-2015). The
    // resolution stays ON the turn path ONLY where the parent ran it (a FRESH
    // sub-LLM situation — the record lane then carries the resolved
    // interpreter). On the degraded/no-sub-LLM path the parent never resolved
    // here, so the resolution moves INSIDE the tracked background job: the
    // turn returns without awaiting the uv probe chain (regression fix), the
    // degrade event, the coalescing, the 30 s budget and the abort/Signal
    // propagation are unchanged, and `input.learnerPython` short-circuits it.
    if (!input.learnerPython && freshSituation !== undefined) {
      learnerPython = await learnerCliOptionsFor(input.projectRoot, {
        onDegrade: (reason) => appendEvent(journalPath, { event: "learner_python_unresolved", reason }),
      });
    }
    const resolvePythonForCli =
      (signal: AbortSignal): Promise<LearnerPythonOptions> =>
        learnerCliOptionsFor(input.projectRoot, {
          // An ABORTED resolution unwinds into this sink during teardown;
          // journaling there would recreate .agent/ while the test rmdir
          // walks the root (ENOTEMPTY). Only real failures are journal-worthy.
          onDegrade: (reason) => {
            if (!signal.aborted) appendEvent(journalPath, { event: "learner_python_unresolved", reason });
          },
        },
        signal,
      );
    const resolvePython =
      input.learnerPython === undefined && freshSituation === undefined
        ? input.resolvePython ?? resolvePythonForCli
        : undefined;
    kickBackgroundRecommend({
      projectRoot: input.projectRoot,
      envText: recommendEnvText,
      topK: recallLearningTopK(input.projectRoot),
      pythonBin: learnerPython.pythonBin,
      argvPrefix: learnerPython.argvPrefix,
      channel: input.recommendChannel,
      timeoutMs: RECOMMEND_BACKGROUND_BUDGET_MS,
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
      ...(resolvePython !== undefined ? { resolvePython } : {}),
      onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
    });
  }
  // The reflection branch is awaited here: it started in parallel with the
  // context chain, so the wait overlaps the situation call above.
  const reflectionResult = await reflectionTask;
  const reflection =
    preReflection ?? (reflectionResult ? formatReflection(reflectionResult) : undefined);
  // RF-NARR-REG T2 (C5): the payload on disk IS the source of truth. The
  // background refresh is an OPTIMIZATION, never a gate: a process-local flag
  // must not hide a valid recommendations.json.
  const recommendedActionsSection = buildRecommendedActionsBody(input.projectRoot);
  // RF-NARR-REG (C8): a degraded pipeline must be LOUD. The [LEARNING] section
  // names every degradation of this turn, so a silent starvation can never
  // masquerade as a healthy learner.
  const pipelineNotes: string[] = [];
  if (!reflectionActive) pipelineNotes.push(t("learning.degraded.reflectionOff", undefined, uiLocale));
  if (deadline.expired()) pipelineNotes.push(t("learning.degraded.budget", undefined, uiLocale));
  if (situationDegraded) pipelineNotes.push(t("learning.degraded.situation", undefined, uiLocale));
  // RF-NARR-CAUSE-01: every degraded section names EXACTLY ONE typed cause, and
  // the [LEARNING] section lists them. A reader can now tell a starved budget
  // from a provider outage from a reasoning-only answer.
  const degradationCauses: Array<{ section: string; cause: NarrativeDegradationCause }> = [];
  const reflectionSectionCause =
    preReflection !== undefined ? reflectionCause : reflectionResult?.cause;
  if (reflectionSectionCause) {
    degradationCauses.push({ section: "reflection", cause: reflectionSectionCause });
  }
  if (situationCause) {
    degradationCauses.push({ section: "situation", cause: situationCause });
  }
  if (contextCause !== undefined) {
    degradationCauses.push({ section: "context", cause: contextCause });
  }
  const learningSections = learningSectionsFor({
    active: learningActive,
    card: withProactiveProposal(learningCard, proactiveProposal),
    situationBody: situationSection,
    recommendedActionsBody: recommendedActionsSection,
    projectRoot: input.projectRoot,
    degradationCauses,
    ...(pipelineNotes.length > 0 ? { pipelineNote: pipelineNotes.join(" · ") } : {}),
  });

  return {
    contextSection,
    contextGeneral,
    situationSection,
    recommendedActionsSection,
    learningSections,
    reflection,
    turnOutput,
    learningActive,
    learnerPython,
    ...(freshSituation !== undefined ? { situationFresh: freshSituation } : {}),
    narrativeBudgetMs: effective,
  };
}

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
  learnerPython: { pythonBin?: string; argvPrefix?: string[] };
  dumpOk: boolean;
  ctx: LearnerPipelineContext;
  /** RF-SEAM-17: whether the helper catalog was rendered this turn (telemetry `index_rendered`). Default false. */
  indexRendered?: boolean;
  /** RF-SEAM-17: backend-specific fields for the journal `turn` event (Python's capability fingerprint). Standard fields win. */
  turnEvent?: Record<string, unknown>;
}

/**
 * Phase 2: register the (environment, action, score) pair, append telemetry,
 * trigger the detached consolidation and journal the turn. Failures never
 * propagate (RNF-522/570).
 */
/** RF-OS-04: script + raw output bytes processed per second of the turn (omitted when invalid). */
function turnThroughput(input: LearnerTurnRecordInput): { throughput?: number } {
  const bps = computeThroughputBps(
    Buffer.byteLength(input.code) + Buffer.byteLength(input.rawOutput), input.durationMs);
  return bps === undefined ? {} : { throughput: bps };
}

export async function recordLearnerTurn(input: LearnerTurnRecordInput): Promise<void> {
  const journalPath = journalPathFor(input.projectRoot);
  if (input.learningActive) {
    const turnScore = parseReinforcementScore(input.reflection);
    if (turnScore !== undefined) {
      await runRecordTurnCli(
        input.projectRoot,
        input.situationSection,
        actionTextForTurn(input.contextGeneral, input.code, input.actionKind),
        turnScore,
        undefined,
        {
          ...input.learnerPython,
          ...(input.signal ? { signal: input.signal } : {}),
          ...turnThroughput(input),
          onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
        },
      );
    } else {
      // RF-NARR-REG (§5.4): a disabled reflection is NOT a failed score — it is an
      // explicit operator decision. The journal says so, so the frozen corpus is
      // never mistaken for a broken pipeline.
      appendEvent(
        journalPath,
        input.reflection === undefined
          ? { event: "reflection_disabled", reason: "reflection off" }
          : { event: "pair_skipped", reason: "no-reinforcement-score" },
      );
    }
  }

  const envelopeBytes = Buffer.byteLength(input.envelope);
  try {
    const identity = resolveSessionId(input.ctx, process.pid);
    const sessionId = identity.session;
    const turnKey = `${input.projectRoot}::${sessionId}`;
    const turnIndex = (learningTurnCounters.get(turnKey) ?? 0) + 1;
    learningTurnCounters.set(turnKey, turnIndex);
    appendTelemetryIfLearning(
      input.projectRoot,
      buildTelemetryRecord({
        script: input.code,
        session: sessionId,
        sessionSource: identity.source,
        turnIndex,
        status: input.ok ? "ok" : "err",
        durationMs: input.durationMs,
        outputBytes: Buffer.byteLength(input.rawOutput),
        envelopeBytes,
        indexRendered: input.indexRendered ?? false,
      }),
    );
    triggerConsolidationIfLearning({ projectRoot: input.projectRoot, extensionRoot: extensionRootPath() });
  } catch {
    /* telemetry must never break a turn */
  }

  appendEvent(journalPath, {
    ...(input.turnEvent ?? {}),
    event: "turn",
    status: input.ok ? "ok" : (input.error ?? "").includes("timed out") ? "timeout" : "err",
    durationMs: input.durationMs,
    scriptBytes: Buffer.byteLength(input.code),
    outputBytes: Buffer.byteLength(input.rawOutput),
    envelopeBytes,
    dumpOk: input.dumpOk,
    language: input.language,
  });
}
