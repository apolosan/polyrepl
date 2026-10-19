// `pyrepl` tool definition — Python REPL execution surface (M3b: Jupyter kernel).
//
// Identical envelope contract as the `luarepl` tool ([ENV]..[END]) but bound to
// the Python/Jupyter backend; the `[INPUT]` fence language hint switches to
// `python` so the Markdown renderer applies Python syntax highlighting in the TUI.
//
// `renderResult` returns a `Markdown` component (from `@earendil-works/pi-tui`)
// whose theme is wired to `getMarkdownTheme()` (from `@earendil-works/pi-coding-agent`).
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  getMarkdownTheme,
  type Theme,
  truncateHead,
  type AgentToolResult,
  type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import * as path from "node:path";

  /** Root of the installed extension — resolved by the shared module (S16) so hooks agree. */
const extensionRootPath = resolveExtensionRoot();

import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { buildEnvelope, buildCollapsedPreview } from "../repl/envelope.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { learningSectionsFor, readLearningState } from "../repl/learning-status.js";
import { formatLibsSegment, readLibsManifest } from "../repl/libs-segment.js";
import { recallLearningActive, recallLearningTopK } from "../repl/learning-flag.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { takeProactiveProposal } from "../repl/learning-proactive.js";
import {
  actionTextForTurn,
  buildSituationBody,
  buildRecommendedActionsBody,
  runRecommendCli,
  runRecordTurnCli,
  parseReinforcementScore,
} from "../repl/learning-v3.js";
import { generateSituation, writeSituation } from "../repl/situation.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
  triggerSurfaceMark,
} from "../repl/learning-telemetry.js";
import {
  KNOWN_PACKS,
  extractCapabilities,
  packsFromCatalog,
  resolveHelpersPayload,
  suggestHelperForError,
} from "../repl/capabilities.js";
import { generateReflection, formatReflection } from "../repl/reflection.js";
import { createJevScoreProvider } from "../repl/jev_score_provider.js";
import { loadIntoEnv as loadCredentialIntoEnv } from "../repl/credential_env.js";
import { recallLocale } from "../i18n/index.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  generateContext,
  parseContextReadOutput,
  type PreviousContext,
} from "../repl/context.js";
import {
  buildPythonContextRegisterSnippet,
  deriveContextFromScript,
} from "../repl/context-store.js";
import {
  generateSubtasks,
  type Subtask,
  type SubtaskState,
} from "../repl/subtasks.js";
import { dispatchSubtasks, type SubagentRunner, type SubagentResult } from "../rlm/orchestrator.js";
import { applyJevDispatchOptions } from "../repl/jev_runtime_hooks.js";
import { appendEvent, appendLearningEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { LuaReplSession } from "../repl/session.js";
import { PythonBackend } from "../repl/backend-python.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { getPolyreplVersion } from "../version.js";

// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as PYREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const PYREPL_VERSION: string = getPolyreplVersion();
const sessions = new Map<string, LuaReplSession>();
/** RF-68: previous turn's AGENT_STATE keys per projectRoot — real state-diff evidence for the reflection prompt. */
const lastStateKeys = new Map<string, string[]>();
/** RF-580: per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();
// RF-67 / RF-HELPERS-ONCE: consume the SHARED session-scoped [HELPERS] gate so
// the catalog is offered exactly ONCE per session across every backend.
// Re-exported for backwards compatibility with existing importers/tests.
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
export { setHelpersSectionVisible, consumeHelpersSection } from "../repl/helpers-gate.js";

/** Tests: clear singletons (kill any live subprocesses) between tmpdirs. */
export function resetSessionsForTests(): void {
  for (const s of sessions.values()) s.kill();
  sessions.clear();
  lastStateKeys.clear();
}

async function getSession(projectRoot: string): Promise<LuaReplSession> {
  let session = sessions.get(projectRoot);
  if (!session) {
    session = new LuaReplSession(projectRoot, new PythonBackend());
    await session.start();
    sessions.set(projectRoot, session);
  }
  return session;
}

interface PyreplDetails {
  status?: "ok" | "error";
  returns?: string[];
  durationMs?: number;
  stateKeys?: string[];
  truncated?: boolean;
  fullPath?: string;
  /** Full envelope kept verbatim for the renderer — never truncated here. */
  envelope?: string;
}

export const pyreplTool = {
  name: "pyrepl",
  label: "Python REPL",
  description:
    "Exclusive Python REPL execution environment: persistent Jupyter kernel. " +
    "Context-as-variable: data lives in Python globals (AGENT_STATE is the root for state between turns); " +
    "only what the script prints (print / sys.stdout.write) or the final expression value enters the context window. " +
    "Prefer the bundled helper packs for file I/O and shell work — fs.read_file / fs.write_file / fs.ls, sh.run — they are token-cheap; raw open()/subprocess remain available when no helper fits (nothing is locked). " +
    "Limits: configurable timeout (100 ms min, 1800000 ms = 30 min max, 120000 ms default), output truncated at 50KB / 2000 lines. " +
    "Ships a pre-built helper library (pure-Python packs: fs, sh, json, web, mcp, text, state, time, path, framework) — run helpers.list() / helpers.help('<name>') to discover. " +
    "MCP tools are invoked directly from pi — pyrepl is not required for them.",
  promptSnippet: "Execute Python code in a persistent Jupyter kernel REPL (exclusive action environment)",
  promptGuidelines: [
    "Use pyrepl when Python tooling is preferred — numerical/scientific/data/ML work, JSON/YAML ergonomics, rich stdlib (pathlib, dataclasses, asyncio), or when the project ecosystem is Python.",
    "Use pyrepl state rules: keep data in the AGENT_STATE dict (persists across turns); print only what you need to see.",
    "Use pyrepl for inspection discipline: check type()/len()/sliced previews first, never print the whole object.",
    "Within pyrepl, PREFER helpers over raw stdlib: fs.read_file(path,{head})/fs.write_file/fs.ls, sh.run(cmd), json.encode/decode, web.fetch, mcp.call, state.get/set, text.peek — helpers return (value, err), never throw; raw open()/subprocess only when no helper matches. Discover BEFORE scripting: helpers.list(), helpers.help('<name>') (params+contract), helpers.search('<kw>').",
  ],
  parameters: Type.Object({
    code: Type.String({
      description: "Python script to execute in this turn. State between turns: dict AGENT_STATE in the kernel globals.",
    }),
    timeout_ms: Type.Optional(
      Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description:
          "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
          "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
          "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
      }),
    ),
  }),
  async execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown } },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: PyreplDetails }> {
    if (signal?.aborted) {
      throw new Error("[CANCELLED] pyrepl turn aborted before start");
    }
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: per-turn tool-activation guard (root-aware; idempotent).
    runBuiltinGuard(projectRoot);
    const timeoutMs = params.timeout_ms ?? 120_000;
        // RF-typesafeai-credential-ts: best-effort load of TYPESAFE_API_KEY from disk
    // so TS-side Jev entry points can see it. Idempotent.
    try { loadCredentialIntoEnv(); } catch { /* never break the turn on credential I/O */ }

const t0 = Date.now();
    const session = await getSession(projectRoot);
    try {
    // RF-66/RF-67: catalog text comes from the Python helper registry itself
    let helpersCatalog: string | undefined;
    const prevStateKeys: string[] = lastStateKeys.get(projectRoot) ?? [];
    // RF-501/P-03/P-04/P-06: the [HELPERS] section carries EITHER the bulk catalog
    // (default, one-shot per session) OR the compact index (POLYREPL_CAPS_INDEX=1|on|always).
    // The index re-arms per turn only in `always` mode; the bulk never re-arms per turn.
    
    const capsMode = (process.env.POLYREPL_CAPS_INDEX ?? "").toLowerCase();
    const indexEnabled = capsMode === "1" || capsMode === "on" || capsMode === "true" || capsMode === "always";
    const indexEveryTurn = capsMode === "always";
    let capabilityPayload: string | undefined;
    let bulk: string | undefined;
    if (consumeHelpersSection() || (indexEnabled && indexEveryTurn)) {
      try {
        bulk = await session.getHelpersCatalog();
      } catch {
        bulk = undefined;
      }
    }
    if (indexEnabled) {
      capabilityPayload =
        bulk !== undefined
          ? resolveHelpersPayload(bulk, { mode: "index", packs: packsFromCatalog(bulk), locale: recallLocale(projectRoot) })
          : resolveHelpersPayload("", { mode: "index", packs: KNOWN_PACKS, locale: recallLocale(projectRoot) });
    } else {
      capabilityPayload = bulk;
    }
    helpersCatalog = capabilityPayload;
    // RF-94 + RF-NMCP-005/006: build the sub-LLM and the native MCP host-call
    // surface BEFORE the turn so Python scripts can call llm_query/rlm_query and
    // mcp.* mid-turn (RF-88 CMD resume path).
    const rlm = buildSessionRlm(ctx ?? {}, projectRoot);
    const mcpHost = createMcpHostCallHandler(getMcpManager(projectRoot));
    const result = rlm || isMcpEnabled()
      ? await session.execWithHostCalls(
          params.code,
          async (req) => {
            if (isMcpHostKind(req.kind)) return mcpHost(req);
            if (req.kind !== "llm_query" && req.kind !== "rlm_query") {
              throw new Error(`Unknown HOST_CALL: ${req.kind}`);
            }
            if (!rlm) throw new Error("HOST_CALL llm_query requires the sub-LLM backend (LUAREPL_RLM=0?)");
            return rlm.llmQuery(req.prompt, { signal });
          },
          { timeoutMs, signal },
        )
      : await session.execute(params.code, { timeoutMs, signal });
    const durationMs = Date.now() - t0;
    const journalPath = journalPathFor(projectRoot);
    // RF-94: wire the sub-LLM (RLM) when the host provides modelRegistry + model.
    // Mirrors the luarepl wiring. Returns null when the gate is closed (graceful
    // degradation: generateContext/generateReflection fall back to NOTICE_NO_LLM).
    const llmQueryForTurn = rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined;
    // RF-72..RF-76: [CONTEXT] pipeline
    let prevCtx: PreviousContext | null = null;
    try {
      const read = await session.execute(buildContextReadSnippet(), { timeoutMs: 5000 });
      if (read.ok) prevCtx = parseContextReadOutput(read.output);
    } catch {
      prevCtx = null;
    }
    const contextResult = await generateContext(
      {
        input: params.code,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        durationMs,
      },
      prevCtx,
      llmQueryForTurn,
      undefined,
      "python", // RF-94: language hint — makes the prompt language-aware
      recallLocale(), // RF-IO-15: UI locale
    );
    if (contextResult.state) {
      try {
        await session.execute(buildContextWriteSnippet(contextResult.state), { timeoutMs: 5000 });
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
      ...(contextResult.notice ? { notice: contextResult.notice } : {})
    });
    const contextSection = contextResult.state?.general ?? prevCtx?.general ?? contextResult.notice;
    // RF-207/208/209: register the execution context in AGENT_STATE under a
    // mnemonic key derived from the action's intent. Match-based update:
    // a similar existing entry is updated in place (no duplicate). Errors
    // here NEVER break the turn.
    try {
      const derived = deriveContextFromScript(params.code, {
        language: "python",
        durationMs,
      });
      const regSnippet = buildPythonContextRegisterSnippet(
        {
          kind: derived.kind,
          intent: derived.intent,
          body: params.code,
          ...(derived.meta ? { meta: derived.meta } : {}),
        },
        { capturedAt: new Date().toISOString() },
      );
      await session.execute(regSnippet, { timeoutMs: 5000 });
    } catch (err) {
      appendEvent(journalPath, {
        event: "context_register_failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // RF-160..RF-166: SUBTASKS decomposition pipeline + multi-agent dispatch.
    // Mirrors the luarepl wiring. Anchored to the rolling session [CONTEXT]
    // (context_general) so branches EXTEND the context thread and individuals
    // are ORTHOGONAL to it. The SubagentRunner produces a synthetic summary
    // (MVP degradation); future iterations may replace it with per-task
    // execution that shares AGENT_STATE via the canonical JSON snapshot.
    let subtasksState: SubtaskState | null = null;
    let subtasksContextAnchored = false;
    let subtasksNotice: string | undefined;
    let dispatchSummaries: string[] = [];
    let queuedTasks: Subtask[] = [];
    try {
      const subtasksResult = await generateSubtasks(
        { input: params.code, language: "python", previousContext: prevCtx?.general },
        llmQueryForTurn,
      );
      subtasksState = subtasksResult.state;
      subtasksContextAnchored = subtasksResult.contextAnchored ?? false;
      subtasksNotice = subtasksResult.notice;
      const syntheticRunner: SubagentRunner = {
        async runSubagent(sub, _sharedStatePath): Promise<SubagentResult> {
          return {
            summary: `[${sub.kind}/${sub.mode}] ${sub.title}`,
            completedAt: new Date().toISOString(),
          };
        },
      };
      const sharedStatePath = `${projectRoot}/.agent/snapshots/agent_state.json`;
      // B.3.1: per-UC Jev Strategy injection (F.1 + F.2). Default-off: see luarepl.ts note.
      const dispatchOptions = applyJevDispatchOptions(
        { signal },
        { kernel: { execute: async (code: string, _timeoutMs?: number) => {
        // B.3.1: pyrepl.ts is in Python session mode. session.execute() routes
        // Python code to the PYTHON child process — this IS the PYREPL kernel
        // for Jev's purposes. Wrap the raw TurnResult into the JSON shape Jev
        // modules expect: { noul: <n>, ... } for gate/escalate, or the Jev-call
        // SDK's raw response for system_one_safe. Here we normalize the result to
        // a JSON string the Jev modules can parse (consistent with the
        // jupyter-hmac contract they expect).
        try {
          const res = await session.execute(code, { timeoutMs: _timeoutMs ?? 30_000 });
          // Jev helpers consume stdout-trimmed values; return JSON.
          const out = (res && typeof (res as { output?: unknown }).output === "string")
            ? (res as { output: string }).output.trim()
            : "";
          return out || "{}";
        } catch (e) {
          // Propagate as a JSON failure string so the Jev modules' catch-all
          // wraps it as JevUnavailable at their layer.
          return JSON.stringify({ error: String(e) });
        }
      } } },
      );
      const dispatch = await dispatchSubtasks(
        subtasksState.subtasks,
        sharedStatePath,
        syntheticRunner,
        dispatchOptions,
      );
      dispatchSummaries = dispatch.subagentResults.map(
        (r) => r.result.summary ?? r.result.error ?? "(no summary)",
      );
      queuedTasks = dispatch.queued;
    } catch (err) {
      subtasksNotice = `(subtasks unavailable — ${err instanceof Error ? err.message : String(err)})`;
    }
    // Memento: dump at end of turn (Restriction 11 / §10)
    let dump: Record<string, unknown>;
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
      session.agentVersion++;
      dump = { ok: true as const, ...snap };
    } catch (err) {
      dump = { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }
    // RF-520/RF-506 (R1): capability fingerprint, render decision, envelope size, and the
    // error-time suggestion (only when POLYREPL_CAPS_SUGGEST=1 — defaults ship off).
    const caps = extractCapabilities(params.code);
    const indexRendered = helpersCatalog !== undefined;
    const helperRegistry = bulk
      ? [...bulk.matchAll(/helpers\.([a-z_]+)\.([A-Za-z_]\w*)/g)].map((mm) => `${mm[1]}.${mm[2]}`)
      : [];
    const helperSuggestion =
      process.env.POLYREPL_CAPS_SUGGEST === "1" && !result.ok
        ? suggestHelperForError(buildToolText(result, null), helperRegistry)
        : null;

    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    if (dump.ok) lastStateKeys.set(projectRoot, stateKeys);
    // Build the Python-shaped [ENV] line
  // S14: what the kernel can import RIGHT NOW (advisory manifest written by the Python probe).
  const libsSegment = formatLibsSegment(readLibsManifest(projectRoot));
    const env = session.pyBoot
      ? {
          lang: "python" as const,
          py: session.pyBoot.py,
          ipykernel: session.pyBoot.ipykernel,
          jc: session.pyBoot.jc,
          zmq: session.pyBoot.zmq,
          rep: `${session.interpreterBin || "python"} ${session.pyBoot.cmd || ""}`.trim(),
          polyrepl: PYREPL_VERSION,
          ...(libsSegment ? { libs: libsSegment } : {}),
        }
      : {
          lang: "python" as const,
          py: "?",
          ipykernel: "?",
          jc: "?",
          zmq: "?",
          rep: "python",
          polyrepl: PYREPL_VERSION,
          ...(libsSegment ? { libs: libsSegment } : {}),
        };
    // RF-616: [LEARNING] — rendered only when the learner's status card exists, so a project that
  // has never consolidated an insight sees no new section at all.
  const learningActive = recallLearningActive(projectRoot);
  const { card: learningCard } = readLearningState(projectRoot);
  // S3: the proposal shown in [LEARNING] is recorded once (persisted) so it is never re-proposed;
  // the gate validates the untrusted signature and de-duplicates while the mark is in flight.
  const proposal = takeProactiveProposal(learningCard, { active: learningActive });
  if (proposal) {
    const requested = triggerSurfaceMark({
      projectRoot,
      extensionRoot: extensionRootPath,
      signature: proposal.sig,
    });
    // S17: the request is observable even when the spawn is refused (degraded runtime).
    appendLearningEvent(projectRoot, {
      event: "proactive_surfaced",
      outcome: requested ? "requested" : "unavailable",
      sig: proposal.sig,
      source: "ts",
    });
  }

// P-14/B10 (RF-751): when a proposal was taken, augment the card's proactive list so
// formatLearningBody renders the line in the [LEARNING] section. Pure helper for testability.
// Typed structurally (no import needed) to avoid pulling the LearningCard type into pyrepl.ts.
interface _ProactiveCardShape { proactive?: Array<{ sig?: string; label?: string }>; }
function effectiveCardForProactive(
  card: _ProactiveCardShape | undefined,
  proposal: { sig: string; label?: string } | null | undefined,
): _ProactiveCardShape | undefined {
  if (!proposal || !card) return card;
  return { ...card, proactive: [...(card.proactive ?? []), { sig: proposal.sig, label: proposal.label ?? proposal.sig }] };
}

  // RF-2003/RF-2008: the v3 learner surfaces ONLY while the learner flag is ON (RF-2012).
// (1) capture the environment interpretation for THIS turn (sub-LLM, natural language, <= 2000 chars).
if (learningActive) {
  const situationResult = await generateSituation(
    { envBody: "", contextGeneral: contextSection, language: "python", ok: result.ok },
    llmQueryForTurn,
    recallLocale(),
  );
  if (situationResult.state) {
    try {
      writeSituation(projectRoot, situationResult.state);
    } catch (err) {
      appendEvent(journalPath, { event: "situation_write_failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  appendEvent(journalPath, { event: "situation", llmUsed: situationResult.llmUsed, ...(situationResult.notice ? { notice: situationResult.notice } : {}) });
  // (2) RF-2006/RF-2007: classify the CURRENT environment and refresh the recommendations BEFORE the
  //     envelope renders them, so the section always reflects the latest pair universe.
  runRecommendCli(projectRoot, buildSituationBody(projectRoot), recallLearningTopK(projectRoot), {
    // RF-2015: the learner CLI runs under the interpreter THIS session resolved, never a bare
    // `python3` from the host PATH (which lacked the learning dependencies and failed silently).
    pythonBin: session.interpreterBin || undefined,
    argvPrefix: session.interpreterArgv.slice(1),
    // RNF-2011: a failure is recorded instead of disappearing into a silent catch.
    onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
  });
}
const situationSection = learningActive ? buildSituationBody(projectRoot) : undefined;
const recommendedActionsSection = learningActive ? buildRecommendedActionsBody(projectRoot) : undefined;
const learningSections = learningSectionsFor({
  active: learningActive,
  card: effectiveCardForProactive(learningCard, proposal),
  situationBody: situationSection,
  recommendedActionsBody: recommendedActionsSection,
  projectRoot,
});
const envelope = buildEnvelope({
  mcp: mcpSectionForTurn(projectRoot),
      env,
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: helperSuggestion
        ? `${buildToolText(result, null)}\n${helperSuggestion}`
        : buildToolText(result, null),
      helpers: helpersCatalog,
      learning: learningSections.learning,
      context: contextSection,
  situation: learningSections.situation,
  recommendedActions: learningSections.recommendedActions,
      subtasks: subtasksState
        ? {
            tasks: subtasksState.subtasks,
            contextAnchored: subtasksContextAnchored,
            summaries: dispatchSummaries,
            queued: queuedTasks,
            ...(subtasksNotice ? { notice: subtasksNotice } : {}),
          }
        : undefined,
      reflection: formatReflection(await generateReflection({
        input: params.code,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        stateKeys,
        prevStateKeys,
        durationMs,
        scriptBytes: Buffer.byteLength(params.code),
        outputBytes: Buffer.byteLength(result.output),
        truncated: false,
        dumpOk: !!(dump as { ok?: boolean }).ok,
      }, llmQueryForTurn, "python", recallLocale(),
      {
        // B.3.1: real PYREPL kernel — session.execute() routes Python code to
        // the Python child process. The Jev gate/escalate hooks activate.
        execute: async (code: string, _timeoutMs?: number): Promise<unknown> => {
          try {
            const res = await session.execute(code, { timeoutMs: _timeoutMs ?? 30_000 });
            return (res && typeof (res as { output?: unknown }).output === "string")
              ? (res as { output: string }).output.trim()
              : "";
          } catch (e) {
            return JSON.stringify({ error: String(e) });
          }
        },
      },
      // RF-typesafeai-toggle-reflect (round 4): wire the Jev score provider so the
      // [reinforcement] line is sourced from Jev when /polyrepl typesafeai is on. The
      // provider routes score_reflection() through the same PYREPL kernel used by
      // the B.3/B.5 gate/escalate hooks above.
      createJevScoreProvider({
        execute: async (code: string, _timeoutMs?: number): Promise<unknown> => {
          try {
            const res = await session.execute(code, { timeoutMs: _timeoutMs ?? 30_000 });
            return (res && typeof (res as { output?: unknown }).output === "string")
              ? (res as { output: string }).output.trim()
              : "";
          } catch (e) {
            return JSON.stringify({ error: String(e) });
          }
        },
      }),
      )), // RF-94: language + llmQuery wiring; RF-IO-15: ui locale

    });

// RF-2004: register the (environment, action, SCORE) pair of this turn. The score is the
// [reinforcement] [score:+/-N] value carried by the reflection; it is MANDATORY and is
// rejected by the Python validator when absent or outside [-10, +10] (RNF-2008).
if (learningActive) {
  const turnScore = parseReinforcementScore(envelope);
  if (turnScore !== undefined) {
    runRecordTurnCli(
      projectRoot,
      situationSection,
      actionTextForTurn(contextResult.state?.general ?? prevCtx?.general, params.code),
      turnScore,
      undefined,
      {
      pythonBin: session.interpreterBin || undefined,
      argvPrefix: session.interpreterArgv.slice(1),
      onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
    });
  } else {
    appendEvent(journalPath, { event: "pair_skipped", reason: "no-reinforcement-score" });
  }
}
    const envelopeBytes = Buffer.byteLength(envelope);
    // RF-580/581/582: AUTOMATIC learning telemetry for EVERY turn (independent of what the model
    // did) plus the DETACHED consolidation trigger. Failures here never affect the turn.
    try {
      // RF-SESSION-ID: pi hands the real session over `sessionManager`, NOT over a `sessionId`
      // field on this context. Reading the phantom field made the `proc-<pid>` fallback win every
      // turn, so the learner's `sessions` gate counted pi restarts instead of work sessions.
      const identity = resolveSessionId(ctx, process.pid);
      const sessionId = identity.session;
      const turnKey = `${projectRoot}::${sessionId}`;
      const turnIndex = (learningTurnCounters.get(turnKey) ?? 0) + 1;
      learningTurnCounters.set(turnKey, turnIndex);
      appendTelemetryIfLearning(
        projectRoot,
        buildTelemetryRecord({
          script: params.code,
          session: sessionId,
          sessionSource: identity.source,
          turnIndex,
          status: result.ok ? "ok" : "err",
          durationMs,
          outputBytes: Buffer.byteLength(result.output),
          envelopeBytes,
          indexRendered,
        }),
      );
      triggerConsolidationIfLearning({ projectRoot, extensionRoot: extensionRootPath });
    } catch {
      /* telemetry must never break a turn */
    }
    appendEvent(journalPath, {
      event: "turn",
      status: result.ok ? "ok" : result.error.includes("timed out") ? "timeout" : "err",
      durationMs,
      scriptBytes: Buffer.byteLength(params.code),
      outputBytes: Buffer.byteLength(result.output),
          caps,
          indexRendered,
          envelopeBytes,
    });
    if (!result.ok) {
      throw new Error(envelope);
    }
    const truncation = truncateHead(envelope, {
      maxLines: DEFAULT_MAX_LINES,
      maxBytes: DEFAULT_MAX_BYTES,
    }) as unknown as TruncationShape;
    let fullPath: string | undefined;
    if (truncation.truncated) {
      fullPath = `${projectRoot}/.agent/last-full-output.log`;
      const { writeFileSync } = await import("node:fs");
      writeFileSync(fullPath, envelope, "utf8");
    }
    const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
    const text = buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);
    return {
      content: [{ type: "text" as const, text }],
      details: {
        status: "ok",
        returns: result.returns,
        durationMs,
        stateKeys,
        truncated: truncation.truncated,
        ...(fullPath ? { fullPath } : {}),
        envelope,
      },
    };
    } finally {
      try { session.kill(); } catch {}
      sessions.delete(projectRoot);
    }
  },
  renderCall(args: { code?: string }, _theme: Theme): Component {
    // RF-98: standardized tool header — `<tool> script (<N> bytes)\n`. The byte
    // count is the UTF-8 size of the user code argument (NOT the output). The
    // trailing newline keeps the call preview visually separated from the body.
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`python script (${bytes} bytes)\n`, 0, 0);
  },
  /**
   * Custom TUI rendering — identical pattern to luarepl.ts but the [INPUT]
   * fence becomes Python syntax-highlighted.
   */
  renderResult(result: AgentToolResult<PyreplDetails>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component {
    const envelope = (result.details as PyreplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "python"),
      1,
      1,
      getMarkdownTheme(),
    );
  },
};
