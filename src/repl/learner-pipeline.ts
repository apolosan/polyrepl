// src/repl/learner-pipeline.ts
//
// RF-JR-93 / RF-LP-93: the unsupervised-learning + JEV pipeline for the Julia
// and SBCL backends.
//
// Lua, Python and JavaScript each had their own copy of this flow; Julia and
// SBCL had NONE, so `/polyrepl learning on` and `/polyrepl typesafeai on` had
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

import { buildSessionRlm } from "./rlm-wiring.js";
import { loadIntoEnv as loadCredentialIntoEnv } from "./credential_env.js";
import {
  generateContext,
  type AgentContextState,
  type PreviousContext,
} from "./context.js";
import { generateSituation, writeSituation } from "./situation.js";
import { generateSubtasks, type Subtask, type SubtaskState } from "./subtasks.js";
import {
  createSyntheticSubagentRunner,
  dispatchSubtasks,
} from "../rlm/orchestrator.js";
import { applyJevDispatchOptions } from "./jev_runtime_hooks.js";
import {
  learningSectionsFor,
  readLearningState,
  type LearningSectionDecision,
} from "./learning-status.js";
import { recallLearningActive, recallLearningTopK } from "./learning-flag.js";
import { generateReflection, formatReflection } from "./reflection.js";
import { createJevScoreProvider } from "./jev_score_provider.js";
import { createJevPythonChannel } from "./jev_python_channel.js";
import { learnerCliOptionsFor } from "./learner-python.js";
import {
  actionTextForTurn,
  buildRecommendedActionsBody,
  buildSituationBody,
  parseReinforcementScore,
  runRecommendCli,
  runRecordTurnCli,
} from "./learning-v3.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
} from "./learning-telemetry.js";
import { appendEvent, journalPathFor } from "./journal.js";
import { buildToolText, type TurnResult } from "../tools/format.js";
import { recallLocale } from "../i18n/index.js";
import { resolveExtensionRoot } from "./extension-root.js";

/** RF-JR-93 / RF-LP-93: backends served by this shared pipeline. */
export type LearnerPipelineLanguage = "julia" | "lisp" | "shell";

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
  ok: boolean;
  error?: string;
  durationMs: number;
  rawOutput: string;
  stateKeys: string[];
  prevStateKeys?: string[];
  dumpOk: boolean;
  ctx: LearnerPipelineContext;
  signal?: AbortSignal;
  /** Language-specific read of `AGENT_STATE.context` (base64 JSON frame). */
  readContext: () => Promise<PreviousContext | null>;
  /** Language-specific write of `AGENT_STATE.context`. */
  writeContext: (state: AgentContextState) => Promise<void>;
}

/** RF-167: per-turn [SUBTASKS] payload (decomposition + dispatch evidence). */
export interface SubtaskTurnState {
  state: SubtaskState;
  contextAnchored: boolean;
  summaries: string[];
  queued: Subtask[];
  notice?: string;
}

export interface LearnerPipelineResult {
  contextSection?: string;
  contextGeneral?: string;
  situationSection?: string;
  recommendedActionsSection?: string;
  learningSections: LearningSectionDecision;
  /** RF-167: decomposition + dispatch state rendered as the [SUBTASKS] section. */
  subtasks?: SubtaskTurnState;
  /** Formatted [REFLECTION] body (includes the [reinforcement] score line). */
  reflection: string;
  /** Turn output formatted exactly as the envelope [OUTPUT] must show it. */
  turnOutput: string;
  learningActive: boolean;
  learnerPython: { pythonBin?: string; argvPrefix?: string[] };
}

/** Extension root resolved once (jsrepl parity: the learner CLI is a Python module). */
let extensionRootPathCache: string | null = null;
function extensionRootPath(): string {
  if (extensionRootPathCache === null) extensionRootPathCache = resolveExtensionRoot();
  return extensionRootPathCache;
}

/** Per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();

/** Test isolation helper — forget the per-session turn counters. */
export function resetLearnerPipelineForTests(): void {
  learningTurnCounters.clear();
}

/**
 * Phase 1: run the [CONTEXT]/[SITUATION]/[RECOMMENDED_ACTIONS]/[LEARNING]
 * pipelines and generate the [REFLECTION], using the sub-LLM (RLM) when the
 * host provides a model and the JEV channel when typesafeai is enabled.
 */
export async function runLearnerPipeline(input: LearnerPipelineInput): Promise<LearnerPipelineResult> {
  const journalPath = journalPathFor(input.projectRoot);
  const rlm = buildSessionRlm(input.ctx ?? {}, input.projectRoot);
  const llmQueryForTurn = rlm
    ? (prompt: string) => rlm.llmQuery(prompt, { signal: input.signal })
    : undefined;
  const learningActive = recallLearningActive(input.projectRoot);
  const { card: learningCard } = readLearningState(input.projectRoot);
  const uiLocale = recallLocale(input.projectRoot);
  const turnResult: TurnResult = input.ok
    ? { ok: true, output: input.rawOutput, returns: [] }
    : { ok: false, output: input.rawOutput, error: input.error ?? "unknown" };
  const turnOutput = buildToolText(turnResult, null);

  // --- [CONTEXT] (Memento): read previous general, generate the new one, write it back.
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
    llmQueryForTurn,
    undefined,
    input.language,
    uiLocale,
  );
  if (contextResult.state) {
    try {
      await input.writeContext(contextResult.state);
    } catch (err) {
      appendEvent(journalPath, {
        event: "context_write_failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  appendEvent(journalPath, {
    event: "context",
    merged: contextResult.merged,
    llmUsed: contextResult.llmUsed,
    ...(contextResult.notice ? { notice: contextResult.notice } : {}),
  });
  const contextGeneral = contextResult.state?.general ?? prevCtx?.general;
  const contextSection = contextGeneral ?? contextResult.notice;

  // --- [SUBTASKS] (RF-160..167): one decomposition sub-LLM call, hard cap of
  // 3 tasks (1 trunk + up to 2 subagents). RNF-27: never breaks the turn.
  let subtasks: SubtaskTurnState | undefined;
  try {
    const decomposition = await generateSubtasks(
      { input: input.code, language: input.language, previousContext: contextGeneral },
      llmQueryForTurn,
    );
    const dispatch = await dispatchSubtasks(
      decomposition.state.subtasks,
      `${input.projectRoot}/.agent/snapshots/agent_state.json`,
      createSyntheticSubagentRunner(),
      applyJevDispatchOptions({ signal: input.signal }, { kernel: createJevPythonChannel() }),
    );
    subtasks = {
      state: decomposition.state,
      contextAnchored: decomposition.contextAnchored ?? false,
      summaries: dispatch.subagentResults.map(
        (r) => r.result.summary ?? r.result.error ?? "(no summary)",
      ),
      queued: dispatch.queued,
      ...(decomposition.notice ? { notice: decomposition.notice } : {}),
    };
    appendEvent(journalPath, {
      event: "subtasks",
      tasks: decomposition.state.subtasks.length,
      llmUsed: decomposition.llmUsed,
      subagents: dispatch.subagentResults.length,
      queued: dispatch.queued.length,
    });
  } catch (err) {
    // RNF-27: the [SUBTASKS] section is simply omitted; the turn continues.
    appendEvent(journalPath, {
      event: "subtasks_failed",
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // --- [SITUATION] + recommendations refresh (learner ON only).
  let learnerPython: { pythonBin?: string; argvPrefix?: string[] } = {};
  if (learningActive) {
    const situationResult = await generateSituation(
      { envBody: "", contextGeneral, language: input.language, ok: input.ok },
      llmQueryForTurn,
      uiLocale,
    );
    if (situationResult.state) {
      try {
        writeSituation(input.projectRoot, situationResult.state);
      } catch (err) {
        appendEvent(journalPath, {
          event: "situation_write_failed",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    appendEvent(journalPath, {
      event: "situation",
      llmUsed: situationResult.llmUsed,
      ...(situationResult.notice ? { notice: situationResult.notice } : {}),
    });
    // The learner CLI is a PYTHON module; the Julia/SBCL interpreters cannot run
    // it, so resolve the Python interpreter that carries the learning deps.
    learnerPython = await learnerCliOptionsFor(input.projectRoot, {
      onDegrade: (reason) => appendEvent(journalPath, { event: "learner_python_unresolved", reason }),
    });
    runRecommendCli(input.projectRoot, buildSituationBody(input.projectRoot), recallLearningTopK(input.projectRoot), {
      ...learnerPython,
      onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
    });
  }
  const situationSection = learningActive ? buildSituationBody(input.projectRoot) : undefined;
  const recommendedActionsSection = learningActive
    ? buildRecommendedActionsBody(input.projectRoot)
    : undefined;
  const learningSections = learningSectionsFor({
    active: learningActive,
    card: learningCard,
    situationBody: situationSection,
    recommendedActionsBody: recommendedActionsSection,
    projectRoot: input.projectRoot,
  });

  // RF-typesafeai-credential-ts: publish TYPESAFE_API_KEY from the credential
  // store into process.env before the JEV channel is created, so a session
  // that only used Julia/Lisp still reaches the Jev scorer. Idempotent; never
  // breaks the turn on credential I/O.
  try {
    loadCredentialIntoEnv();
  } catch {
    /* never break the turn on credential I/O */
  }

  // --- [REFLECTION]: sub-LLM prose + JEV [reinforcement] when typesafeai is ON.
  const reflection = formatReflection(await generateReflection(
    {
      input: input.code,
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
    },
    llmQueryForTurn,
    input.language,
    uiLocale,
    // RF-typesafeai-any-repl: the JEV gate/escalate/score snippets are PYTHON.
    // Creating the channel is lazy; the warm worker only spawns on first use.
    createJevPythonChannel(),
    createJevScoreProvider(createJevPythonChannel()),
  ));

  return {
    contextSection,
    contextGeneral,
    situationSection,
    recommendedActionsSection,
    learningSections,
    ...(subtasks ? { subtasks } : {}),
    reflection,
    turnOutput,
    learningActive,
    learnerPython,
  };
}

export interface LearnerTurnRecordInput {
  projectRoot: string;
  language: LearnerPipelineLanguage;
  code: string;
  ok: boolean;
  error?: string;
  durationMs: number;
  rawOutput: string;
  envelope: string;
  reflection: string;
  contextGeneral?: string;
  situationSection?: string;
  learningActive: boolean;
  learnerPython: { pythonBin?: string; argvPrefix?: string[] };
  dumpOk: boolean;
  ctx: LearnerPipelineContext;
}

/**
 * Phase 2: register the (environment, action, score) pair, append telemetry,
 * trigger the detached consolidation and journal the turn. Failures never
 * propagate (RNF-522/570).
 */
export function recordLearnerTurn(input: LearnerTurnRecordInput): void {
  const journalPath = journalPathFor(input.projectRoot);
  if (input.learningActive) {
    const turnScore = parseReinforcementScore(input.reflection);
    if (turnScore !== undefined) {
      runRecordTurnCli(
        input.projectRoot,
        input.situationSection,
        actionTextForTurn(input.contextGeneral, input.code),
        turnScore,
        undefined,
        {
          ...input.learnerPython,
          onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
        },
      );
    } else {
      appendEvent(journalPath, { event: "pair_skipped", reason: "no-reinforcement-score" });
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
        indexRendered: false,
      }),
    );
    triggerConsolidationIfLearning({ projectRoot: input.projectRoot, extensionRoot: extensionRootPath() });
  } catch {
    /* telemetry must never break a turn */
  }

  appendEvent(journalPath, {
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
