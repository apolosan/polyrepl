// `luarepl` tool definition — single Facade/Gateway action surface for the agent.
//
// `renderResult` returns a `Markdown` component (from `@earendil-works/pi-tui`)
// whose theme is wired to `getMarkdownTheme()` (from `@earendil-works/pi-coding-agent`).
// The theme's `highlightCode` delegates to `cli-highlight`, so the `[INPUT]`
// fence in our envelope (language: "lua") is rendered as Lua syntax-highlighted
// code in the TUI. The rest of the envelope sections render as monospace text.
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  getMarkdownTheme,
  type Theme,
  truncateHead,
  type AgentToolResult,
  type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { buildEnvelope , buildCollapsedPreview } from "../repl/envelope.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { generateReflection, formatReflection } from "../repl/reflection.js";
import { createJevScoreProvider } from "../repl/jev_score_provider.js";
import { createJevPythonChannel } from "../repl/jev_python_channel.js";
import { loadIntoEnv as loadCredentialIntoEnv } from "../repl/credential_env.js";
import { recallLocale } from "../i18n/index.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { learningSectionsFor, readLearningState } from "../repl/learning-status.js";
import { recallLearningActive, recallLearningTopK } from "../repl/learning-flag.js";
import { takeProactiveProposal } from "../repl/learning-proactive.js";
import {
  actionTextForTurn,
  buildSituationBody,
  buildRecommendedActionsBody,
  parseReinforcementScore,
  runRecommendCli,
  runRecordTurnCli,
} from "../repl/learning-v3.js";
import { generateSituation, writeSituation } from "../repl/situation.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
  triggerSurfaceMark,
} from "../repl/learning-telemetry.js";
import { learnerCliOptionsFor } from "../repl/learner-python.js";

import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  generateContext,
  parseContextReadOutput,
  type PreviousContext,
} from "../repl/context.js";
import {
  buildContextRegisterSnippet,
  deriveContextFromScript,
} from "../repl/context-store.js";
import {
  generateSubtasks,
  type Subtask,
  type SubtaskState,
} from "../repl/subtasks.js";
import { dispatchSubtasks, type SubagentRunner, type SubagentResult } from "../rlm/orchestrator.js";
import { applyJevDispatchOptions } from "../repl/jev_runtime_hooks.js";
import { appendEvent } from "../repl/journal.js";
import { LuaReplSession } from "../repl/session.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { getPolyreplVersion } from "../version.js";
// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as LUAREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const LUAREPL_VERSION: string = getPolyreplVersion();
// RF-typesafeai-extension-root (parity with pyrepl.ts): resolved once at module load
// so triggerSurfaceMark() in the v3 learner pipeline receives the same path the
// extension would resolve on its own. resolveExtensionRoot fails loudly when it
// cannot find the package root.
const extensionRootPath = resolveExtensionRoot();
const sessions = new Map<string, LuaReplSession>();
/** RF-68: previous turn's AGENT_STATE keys per projectRoot — real state-diff evidence for the reflection prompt. */
const lastStateKeys = new Map<string, string[]>();
/** RF-580: per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();
// RF-67 / RF-HELPERS-ONCE: consume the SHARED session-scoped [HELPERS] gate so
// the catalog is offered exactly ONCE per session across every backend.
// Re-exported for backwards compatibility with existing importers/tests.
import { consumeHelpersSection } from "../repl/helpers-gate.js";
export { setHelpersSectionVisible, consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
/** Tests: clear singletons (kill any live subprocesses) between tmpdirs. */
export function resetSessionsForTests(): void {
  for (const s of sessions.values()) s.kill();
  sessions.clear();
  lastStateKeys.clear();
}
async function getSession(projectRoot: string): Promise<LuaReplSession> {
  let session = sessions.get(projectRoot);
  if (!session) {
    session = new LuaReplSession(projectRoot);
    await session.start();
    sessions.set(projectRoot, session);
  }
  return session;
}
interface LuareplDetails {
  status?: "ok" | "error";
  returns?: string[];
  durationMs?: number;
  stateKeys?: string[];
  truncated?: boolean;
  fullPath?: string;
  /** Full envelope kept verbatim for the renderer — never truncated here. */
  envelope?: string;
}
export const luareplTool = {
  name: "luarepl",
  label: "Lua REPL",
  description:
    "Exclusive action execution environment: persistent Lua REPL (RLM). " +
    "Context-as-variable: data lives in Lua variables (AGENT_STATE is the root for state between turns); " +
    "only what the script prints (print/io.write) or returns enters the context window. " +
    "Prefer the bundled helper packs for file I/O and shell work — fs.read_file/fs.write_file/fs.ls, sh.run — they are token-cheap; raw io.open/os.execute or any other Lua stdlib remain available when no helper fits (nothing is locked). " +
    "Limits: configurable timeout (100 ms min, 1800000 ms = 30 min max, 120000 ms default), output truncated at 50KB / 2000 lines. " +
    "Ships a pre-built helper library (pure-Lua packs: fs, sh, json, web, mcp, text, state, time, path, vcs, proc) — run helpers.list() / helpers.help('<name>') to discover. " +
    "MCP tools are invoked directly from pi — luarepl is not required for them.",
  promptSnippet: "Execute Lua code in a persistent REPL (exclusive action environment)",
  promptGuidelines: [
    "Use luarepl for EVERY action on the system (file read/write/edit/search/execution/build/tests/git) — it replaces granular tools.",
    "Use luarepl state rules: keep data in Lua variables (AGENT_STATE persists across turns); print only what you need to see.",
    "Use luarepl for inspection discipline: check metadata first (#t, type(t), sliced previews), never dump raw data.",
    "Within luarepl, PREFER helpers over raw stdlib: fs.read_file(path,{head})/fs.write_file/fs.ls, sh.run(cmd), json.encode/decode, web.fetch, mcp.call, state.get/set, text.peek — helpers return (value, err), never throw; raw io.open/os.execute only when no helper matches. Discover BEFORE scripting: helpers.list(), helpers.help('<name>') (params+contract), helpers.search('<kw>').",
  ],
  parameters: Type.Object({
    code: Type.String({
      description: "Lua script to execute in this turn. State between turns: global table AGENT_STATE.",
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
    ctx?: { cwd?: string; modelRegistry?: unknown; model?: unknown; sessionManager?: { getSessionId?: () => unknown } },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: LuareplDetails }> {
    // RF-09: pre-aborted signal -> fail fast, no spawn
    if (signal?.aborted) {
      throw new Error("[CANCELLED] luarepl turn aborted before start");
    }
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: invariant — no agent turn runs with builtins active. Thread the
    // session root so the guard reads the SAME state the command wrote.
    runBuiltinGuard(projectRoot);
    const timeoutMs = params.timeout_ms ?? 120_000;
    // RF-typesafeai-credential-ts: best-effort load of the TYPESAFE_API_KEY from the
    // credential file so TS-side Jev entry points can see it. Safe to call repeatedly;
    // subsequent calls are idempotent ("env_already_set").
    try { loadCredentialIntoEnv(); } catch { /* never break the turn on credential I/O */ }

    const t0 = Date.now();
    const session = await getSession(projectRoot);
    try {
    // RF-66/RF-67: catalog text comes from the Lua helper registry itself
    let helpersCatalog: string | undefined;
    const prevStateKeys: string[] = lastStateKeys.get(projectRoot) ?? [];
    if (consumeHelpersSection()) {
      try {
        helpersCatalog = await session.getHelpersCatalog();
      } catch {
        helpersCatalog = undefined;
      }
    }
    // M1 / RF-13: route the turn through the host-call bridge when RLM is available.
    // RF-94: extracted to buildSessionRlm() (src/repl/rlm-wiring.ts) so the
    // gate + construction is unit-testable; both tools share the helper.
    const rlm = buildSessionRlm(ctx ?? {}, projectRoot);
    // RF-NMCP-005/006: the same host-call channel serves the native MCP surface.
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
    // RF-72..RF-76: [CONTEXT] pipeline — read previous general from AGENT_STATE,
    // run the specific (+merge) sub-LLM analyses and write the new state back
    // BEFORE the snapshot dump so AGENT_STATE.context persists (Memento).
    // Degradation: previous general preserved; explicit notice when none exists.
    // The pipeline NEVER breaks the turn (Fallback).
    const journalPath = `${projectRoot}/.agent/events.log`;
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
      rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined,
      undefined,
      "lua", // RF-94: language hint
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
    // a similar existing entry is updated in place (no duplicate). The body
    // is the executed script (compacted — preview + hash survive; full text
    // never enters AGENT_STATE). Errors here NEVER break the turn.
    try {
      const derived = deriveContextFromScript(params.code, {
        language: "lua",
        durationMs,
      });
      const regSnippet = buildContextRegisterSnippet(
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
    // The decomposition is anchored to the rolling session [CONTEXT]
    // (context_general) so branches EXTEND the context thread and individuals
    // are ORTHOGONAL to it. Dispatch runs AFTER the main execute (which runs
    // the trunk) but BEFORE the envelope build, so the user sees both the
    // plan and the subagent summaries in the same [SUBTASKS] section.
    let subtasksState: SubtaskState | null = null;
    let subtasksContextAnchored = false;
    let subtasksNotice: string | undefined;
    let dispatchSummaries: string[] = [];
    let queuedTasks: Subtask[] = [];
    try {
      const subtasksResult = await generateSubtasks(
        { input: params.code, language: "lua", previousContext: prevCtx?.general },
        rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined,
      );
      subtasksState = subtasksResult.state;
      subtasksContextAnchored = subtasksResult.contextAnchored ?? false;
      subtasksNotice = subtasksResult.notice;
      // RF-162: dispatch up to 2 non-trunk subagents. The MVP SubagentRunner
      // produces a synthetic summary derived from the task title + mode; a
      // future iteration may replace this with real per-task execution
      // (e.g., spawning a child REPL session sharing AGENT_STATE).
      const syntheticRunner: SubagentRunner = {
        async runSubagent(sub, _sharedStatePath): Promise<SubagentResult> {
          // Synthetic summary — honest degradation (RNF-27) for the MVP.
          return {
            summary: `[${sub.kind}/${sub.mode}] ${sub.title}`,
            completedAt: new Date().toISOString(),
          };
        },
      };
      const sharedStatePath = `${projectRoot}/.agent/snapshots/agent_state.json`;
      // B.3.1: per-UC Jev Strategy injection (F.1 + F.2). Default-off: when
      // POLYREPL_JEV_FANOUT and POLYREPL_JEV_RERANK are unset, applyJevDispatchOptions
      // returns {} and the dispatch path is byte-identical to the pre-wire behavior.
      // RF-typesafeai-any-repl: the Jev hooks (F.1/F.2/B.3/B.5/F.3) run PYTHON snippets, so the
      // Lua session cannot host them — they used to stay dormant here and every gate reported
      // "(Jev unavailable: no_kernel)". The dedicated Python channel now serves every REPL.
      const dispatchOptions = applyJevDispatchOptions(
        { signal },
        { kernel: createJevPythonChannel() },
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
      // RNF-27: subtasks NEVER break the main turn.
      subtasksNotice = `(subtasks unavailable — ${err instanceof Error ? err.message : String(err)})`;
    }
    // Memento: dump ALWAYS at end of turn (Restriction 11 / §10)
    let dump: Record<string, unknown>;
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
      session.agentVersion++;
      dump = { ok: true as const, ...snap };
    } catch (err) {
      dump = { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }
    appendEvent(`${projectRoot}/.agent/events.log`, {
      event: "turn",
      status: result.ok ? "ok" : result.error.includes("timed out") ? "timeout" : "err",
      durationMs,
      scriptBytes: Buffer.byteLength(params.code),
      outputBytes: Buffer.byteLength(result.output)
    });
    // RF-06: ALL keys surface in the envelope (Restriction 11 / §10);
    // the previous `.slice(0, 20)` hid audit data. No arbitrary cap.
    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    if (dump.ok) lastStateKeys.set(projectRoot, stateKeys);
    // RF-2003 / RF-2006 / RF-2008 / RF-2015-lua / RNF-2011 / RNF-205: drive the v3
    // unsupervised-learning pipeline from the Lua tool's execute path, mirroring
    // pyrepl.ts so the autoencoder + X-Means/k-NN clustering pass runs on every
    // Lua turn when the learner is ON. luarepl does NOT own a Python session, so
    // the learner CLI is launched under the interpreter resolved by
    // learner-python.ts (PYREPL_PYTHON -> uv -> python3 chain). A missing
    // learner never breaks the turn (graceful degradation).
    const learningActive = recallLearningActive(projectRoot);
    const { card: learningCard } = readLearningState(projectRoot);
    // S3 (parity with pyrepl.ts): the [LEARNING] proposal is recorded once before
    // render so it is never re-proposed in the same session.
    const proposal = takeProactiveProposal(learningCard, { active: learningActive });
    if (proposal) {
      const requested = triggerSurfaceMark({
        projectRoot,
        extensionRoot: extensionRootPath,
        signature: proposal.sig,
      });
      appendEvent(journalPath, {
        event: "proactive_surfaced",
        outcome: requested ? "requested" : "unavailable",
        sig: proposal.sig,
        source: "ts",
      });
    }
    if (learningActive) {
      // (1) Generate the situation interpretation (sub-LLM, <= 2000 chars).
      const situationResult = await generateSituation(
        { envBody: "", contextGeneral: contextSection, language: "lua", ok: result.ok },
        rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined,
        recallLocale(),
      );
      if (situationResult.state) {
        try { writeSituation(projectRoot, situationResult.state); }
        catch (err) {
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
    }
    // RF-2015: learner CLI interpreter resolution (hoisted out of the learningActive
    // block so the RF-2004 record-turn path below can reuse the SAME interpreter).
    let learnerOpts: { pythonBin?: string; argvPrefix?: string[] } = {};
    if (learningActive) {
      // (2) RF-2006/RF-2007: refresh the recommendations before the envelope
      //     renders, so the [RECOMMENDED_ACTIONS] section always reflects the
      //     latest pair universe (autoencoder + X-Means/k-NN pass).
      learnerOpts = await learnerCliOptionsFor(projectRoot, {
        onDegrade: (reason) =>
          appendEvent(journalPath, { event: "learner_python_degraded", reason }),
      });
      runRecommendCli(projectRoot, buildSituationBody(projectRoot), recallLearningTopK(projectRoot), {
        pythonBin: learnerOpts.pythonBin,
        argvPrefix: learnerOpts.argvPrefix,
        onError: (info) =>
          appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
      });
    }
    // Build [LEARNING] / [SITUATION] / [RECOMMENDED_ACTIONS] bodies (omitted when
    // the learner is off or the corresponding file is absent).
    const situationSection = learningActive ? buildSituationBody(projectRoot) : undefined;
    const recommendedActionsSection = learningActive
      ? buildRecommendedActionsBody(projectRoot)
      : undefined;
    const effectiveCardForProactive = (
      card: { proactive?: Array<{ sig?: string; label?: string }> } | undefined,
      proposalArg: { sig: string; label?: string } | null | undefined,
    ): { proactive?: Array<{ sig?: string; label?: string }> } | undefined => {
      if (!proposalArg || !card) return card;
      return {
        ...card,
        proactive: [
          ...(card.proactive ?? []),
          { sig: proposalArg.sig, label: proposalArg.label ?? proposalArg.sig },
        ],
      };
    };
    const learningSections = learningSectionsFor({
      active: learningActive,
      card: effectiveCardForProactive(learningCard, proposal),
      situationBody: situationSection,
      recommendedActionsBody: recommendedActionsSection,
      projectRoot,
    });
    const envelope = buildEnvelope({
      mcp: mcpSectionForTurn(projectRoot),
      env: session.backend.language === "python" && session.pyBoot
        ? { lang: "python", py: session.pyBoot.py, ipykernel: session.pyBoot.ipykernel, jc: session.pyBoot.jc, zmq: session.pyBoot.zmq, rep: `${session.interpreterBin || "python"} ${session.pyBoot.cmd || ""}`, polyrepl: LUAREPL_VERSION }
        : { lua: session.luaVersion, rep: `${session.interpreterBin || "lua"} -i`, polyrepl: LUAREPL_VERSION },
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: buildToolText(result, null),
      helpers: helpersCatalog,
      context: contextSection,
      learning: learningSections.learning,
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
        stateKeys: dump.ok ? ((dump.keys as string[]) ?? []) : [],
        prevStateKeys,
        durationMs,
        scriptBytes: Buffer.byteLength(params.code),
        outputBytes: Buffer.byteLength(result.output),
        truncated: false,
        dumpOk: !!(dump as { ok?: boolean }).ok,
      }, rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined, "lua", recallLocale(),
        // RF-typesafeai-toggle-reflect (round 4): wire jevDeps so the Jev score
        // overrides the sub-LLM's [reinforcement] line when /polyrepl typesafeai
        // is on. We load the credential from disk first so process.env.TYPESAFE_API_KEY
        // is visible to the Jev Python helper before the kernel call.
        // RF-typesafeai-any-repl: the gate/escalate kernel and the score provider both run on
        // the dedicated Python channel, so a Lua turn gets the same Jev behaviour as PYREPL.
        createJevPythonChannel(),
        createJevScoreProvider(createJevPythonChannel()),
      )),

    });
    // RF-2004: register the (environment, action, SCORE) pair of this turn. The score is the
    // [reinforcement] [score:+/-N] value carried by the reflection; it is MANDATORY and is
    // rejected by the Python validator when absent or outside [-10, +10] (RNF-2008). Mirrors
    // pyrepl.ts and jsrepl.ts so the LUAREPL execute path closes the par-data loop on every turn.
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
            pythonBin: learnerOpts.pythonBin,
            argvPrefix: learnerOpts.argvPrefix,
            onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
          },
        );
      } else {
        appendEvent(journalPath, { event: "pair_skipped", reason: "no-reinforcement-score" });
      }
    }
    if (!result.ok) {
      // RF-07: error propagated as exception -> isError: true in the LLM
      throw new Error(envelope);
    }
    // RF-580/581/582: AUTOMATIC learning telemetry for EVERY turn (independent of what the model
    // did) plus the DETACHED consolidation trigger. Failures here never affect the turn.
    const envelopeBytes = Buffer.byteLength(envelope);
    try {
      // RF-SESSION-ID: pi hands the real session over `sessionManager`, NOT over `mock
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
          indexRendered: helpersCatalog !== undefined,
        }),
      );
      triggerConsolidationIfLearning({ projectRoot, extensionRoot: extensionRootPath });
    } catch {
      /* telemetry must never break a turn */
    }

    // We keep the FULL envelope in `details.envelope` for the renderer (renderResult)
    // and apply the 50KB / 2000-line gate on `content[0].text` for safety. When the
    // text is truncated we also write the full envelope to `.agent/last-full-output.log`
    // and surface the path so the model can recover the missing tail.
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
        stateKeys: dump.ok ? (dump.keys as string[]) : [],
        truncated: truncation.truncated,
        ...(fullPath ? { fullPath } : {}),
        envelope, // full envelope, used by renderResult for Markdown rendering
      },
    };
    } finally {
      try { session.kill(); } catch {}
      sessions.delete(projectRoot);
    }
  },
  /**
   * Custom TUI rendering for the tool result. Renders the envelope as a
   * Markdown document so the `[INPUT]` ```lua fence is syntax-highlighted
   * (via `cli-highlight`). Falls back to the truncated content text when the
   * envelope is missing in details.
   */
  renderResult(result: AgentToolResult<LuareplDetails>, options: ToolRenderResultOptions | undefined, theme: Theme): Component {
    const envelope = (result.details as LuareplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
        // RF-45: custom renderers must honor ToolRenderResultOptions.expanded —
    // pi only collapses output through the fallback text renderer otherwise.
    // Collapsed is display-only: the full envelope still ships to the model.
    // RF-48: size-based default — large envelopes collapse even when the
    // toggle option is absent (pi 0.84.x passes expanded; older builds may not).
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "lua"),
      1,
      0,
      getMarkdownTheme(),
      undefined,
      { renderLatex: false },
    );
  },
  /**
   * Custom TUI rendering for the in-flight call: shows the script as Lua code
   * so the user sees what is being executed with proper highlighting.
   */
  renderCall(args: { code?: string }, _theme: Theme): Component {
    // RF-31: renderCall emits a brief summary only — the raw script body
    // is rendered (with the [INPUT] tag + Lua syntax highlight) by renderResult
    // via buildEnvelope. Echoing the body here duplicates it in the TUI.
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`lua script (${bytes} bytes)\n`, 0, 0);
  },
};
