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
// RF-1103: the turn payload seam — a script (default) or an executed tool call (onlyTool mode).
import { readTurnPayload, toolTurnResult } from "../repl/turn-payload.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { learningSectionsFor, readLearningState } from "../repl/learning-status.js";
import { formatLibsSegment, readLibsManifest } from "../repl/libs-segment.js";
import { recallLearningActive, recallLearningTopK } from "../repl/learning-flag.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { takeProactiveProposal, withProactiveProposal } from "../repl/learning-proactive.js";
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
import { appendEvent, appendLearningEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm, narrativeQueryFor } from "../repl/rlm-wiring.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { ReplSession } from "../repl/session.js";
import { PythonBackend } from "../repl/backend-python.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { backendGuidelines } from "./conformance.js";
import { getPolyreplVersion } from "../version.js";

// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as PYREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const PYREPL_VERSION: string = getPolyreplVersion();
const sessions = new Map<string, ReplSession>();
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

async function getSession(projectRoot: string): Promise<ReplSession> {
  let session = sessions.get(projectRoot);
  if (!session) {
    session = new ReplSession(projectRoot, new PythonBackend());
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
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("python"),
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
    // RF-1103: the turn payload — a script (default) or an executed tool call (onlyTool mode).
    const payload = readTurnPayload(params);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;

        // RF-typesafeai-credential-ts: best-effort load of TYPESAFE_API_KEY from disk
    // so TS-side Jev entry points can see it. Idempotent.
    try { loadCredentialIntoEnv(); } catch { /* never break the turn on credential I/O */ }

const t0 = Date.now();
    const session = await getSession(projectRoot);
    // RF-XLANG-03 (Python surface): a pooled kernel must see keys another REPL published
    // since boot. Fills ONLY missing keys; a failure degrades into the journal.
    try {
      await (session as unknown as { refreshSharedState?: (o: { timeoutMs: number }) => Promise<void> })
        .refreshSharedState?.({ timeoutMs: 5000 });
    } catch (err) {
      appendEvent(journalPathFor(projectRoot), {
        event: "shared_state_refresh_failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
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
    // RF-1114: a tool-mode turn must not consume the one-shot [HELPERS] gate.
    if ((payload.kind !== "tool" && consumeHelpersSection()) || (indexEnabled && indexEveryTurn)) {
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
    let result: Awaited<ReturnType<typeof session.execute>>;
    try {
      result = payload.kind === "tool"
        ? toolTurnResult(payload.tool)
        : rlm || isMcpEnabled()
        ? await session.execWithHostCalls(
            payload.code,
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
        : await session.execute(payload.code, { timeoutMs, signal });
    } catch (err) {
      // RF-CONF-07: infra failure reaches the journal; the throw contract (RF-07) stays.
      appendEvent(`${projectRoot}/.agent/events.log`, {
        event: "session_error",
        backend: "python",
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
    const durationMs = Date.now() - t0;
    const journalPath = journalPathFor(projectRoot);
    // RF-94: wire the sub-LLM (RLM) when the host provides modelRegistry + model.
    // Mirrors the luarepl wiring. Returns null when the gate is closed (graceful
    // degradation: generateContext/generateReflection fall back to NOTICE_NO_LLM).
    // RF-NMCP-024/025: narrative calls are tool-less + deadline-bounded;
    // the host-call handler below keeps the tool-enabled default.
    const llmQueryForTurn = narrativeQueryFor(rlm, signal);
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
        input: turnInput,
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
      const derived = deriveContextFromScript(turnInput, {
        language: "python",
        durationMs,
      });
      const regSnippet = buildPythonContextRegisterSnippet(
        {
          kind: derived.kind,
          intent: derived.intent,
          body: turnInput,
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
    const caps = extractCapabilities(turnInput);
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
  // RF-LEARN-WARM-02: one warm child per session; the sync CLI is only the degradation path.
  await runRecommendCli(projectRoot, buildSituationBody(projectRoot), recallLearningTopK(projectRoot), {
    // RF-2015: the learner CLI runs under the interpreter THIS session resolved, never a bare
    // `python3` from the host PATH (which lacked the learning dependencies and failed silently).
    pythonBin: session.interpreterBin || undefined,
    argvPrefix: session.interpreterArgv.slice(1),
    ...(signal ? { signal } : {}),
    // RNF-2011: a failure is recorded instead of disappearing into a silent catch.
    onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
  });
}
const situationSection = learningActive ? buildSituationBody(projectRoot) : undefined;
const recommendedActionsSection = learningActive ? buildRecommendedActionsBody(projectRoot) : undefined;
const learningSections = learningSectionsFor({
  active: learningActive,
  card: withProactiveProposal(learningCard, proposal),
  situationBody: situationSection,
  recommendedActionsBody: recommendedActionsSection,
  projectRoot,
});
const envelope = buildEnvelope({
  mcp: mcpSectionForTurn(projectRoot),
      env,
      stateKeys,
      agentVersion: session.agentVersion,
      input: turnInput,
      output: helperSuggestion
        ? `${buildToolText(result, null)}\n${helperSuggestion}`
        : buildToolText(result, null),
      helpers: helpersCatalog,
      learning: learningSections.learning,
      context: contextSection,
  situation: learningSections.situation,
  recommendedActions: learningSections.recommendedActions,
      // RF-CONF-01: the Memento outcome is a SECTION in every backend, not a journal-only flag.
      dump: dump as Parameters<typeof buildEnvelope>[0]["dump"],
      reflection: formatReflection(await generateReflection({
        input: turnInput,
        actionKind: payload.kind === "tool" ? "tool" : undefined,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        stateKeys,
        prevStateKeys,
        durationMs,
        scriptBytes: Buffer.byteLength(turnInput),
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
    await runRecordTurnCli(
      projectRoot,
      situationSection,
      actionTextForTurn(contextResult.state?.general ?? prevCtx?.general, turnInput),
      turnScore,
      undefined,
      {
        pythonBin: session.interpreterBin || undefined,
        argvPrefix: session.interpreterArgv.slice(1),
        ...(signal ? { signal } : {}),
        onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
      },
    );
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
          script: turnInput,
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
      scriptBytes: Buffer.byteLength(turnInput),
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
