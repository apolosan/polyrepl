// RF-99: jsreplTool — third per-language delegate behind polyreplTool.
// Mirrors pyrepl.ts's envelope contract ([ENV]..[END], RF-795): learning-gated
// sections, situation/recommendations, reflection (with a JS execute hook for
// the sub-LLM/Jev bridges), telemetry + journal, and a renderResult that
// collapses to the ## [JSREPL] preview. The delegate drives the REAL session
// API (ReplSession + JsBackend) — regression guard for the field report
//   "polyrepl / JSREPL: turn failed: session.runTurn is not a function".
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
import { buildEnvelope, buildCollapsedPreview } from "../repl/envelope.js";
// RF-1103: the turn payload seam — a script (default) or an executed tool call (onlyTool mode).
import { readTurnPayload, toolTurnResult } from "../repl/turn-payload.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { learningSectionsFor, readLearningState } from "../repl/learning-status.js";
import { recallLearningActive, recallLearningTopK } from "../repl/learning-flag.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import {
  actionTextForTurn,
  buildSituationBody,
  buildRecommendedActionsBody,
  runRecommendCli,
  runRecordTurnCli,
  parseReinforcementScore,
} from "../repl/learning-v3.js";
import { generateSituation, writeSituation } from "../repl/situation.js";
import { learnerCliOptionsFor } from "../repl/learner-python.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
} from "../repl/learning-telemetry.js";
import {
  buildJsContextReadSnippet,
  buildJsContextWriteSnippet,
  generateContext,
  parseJsContextReadOutput,
  type PreviousContext,
} from "../repl/context.js";
import { generateReflection, formatReflection } from "../repl/reflection.js";
import { createJevScoreProvider } from "../repl/jev_score_provider.js";
import { createJevPythonChannel } from "../repl/jev_python_channel.js";
import { takeProactiveProposal, withProactiveProposal } from "../repl/learning-proactive.js";
import { triggerSurfaceMark } from "../repl/learning-telemetry.js";
import { recallLocale } from "../i18n/index.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm, narrativeQueryFor } from "../repl/rlm-wiring.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { loadIntoEnv as loadCredentialIntoEnv } from "../repl/credential_env.js";
import { ReplSession } from "../repl/session.js";
import { JsBackend } from "../repl/backend-js.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { backendGuidelines } from "./conformance.js";
import { getPolyreplVersion } from "../version.js";

const extensionRootPath = resolveExtensionRoot();
export const JSREPL_VERSION: string = getPolyreplVersion();

/** Per-project session pool (one ReplSession per projectRoot, JS backend). */
const sessionByRoot = new Map<string, ReplSession>();
/** RF-68: previous turn's AGENT_STATE keys per projectRoot — reflection evidence. */
const lastStateKeys = new Map<string, string[]>();
/** Per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();

/** RF-784: test isolation — kill all sessions. */
export function killAllJsReplForTests(): void {
  for (const sess of sessionByRoot.values()) {
    try { sess.kill?.(); } catch { /* ignore */ }
  }
  sessionByRoot.clear();
  lastStateKeys.clear();
}

/** RF-784/RF-797: pooled session, started once per project root (node bridge). */
async function getSession(projectRoot: string): Promise<ReplSession> {
  let s = sessionByRoot.get(projectRoot);
  if (!s) {
    s = new ReplSession(projectRoot, new JsBackend());
    await s.start();
    sessionByRoot.set(projectRoot, s);
  }
  return s;
}

/** RF-03/RF-795: persist AGENT_STATE every turn (dump failure never fails the turn). */
async function persistSnapshotSafe(
  session: ReplSession,
  timeoutMs: number,
): Promise<{ keys: string[]; dump: { ok: true; path: string; bytes: number; keyCount: number } | { ok: false; reason: string } }> {
  try {
    const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
    session.agentVersion++;
    return {
      keys: snap.keys,
      dump: { ok: true, path: snap.path, bytes: snap.bytes, keyCount: snap.keyCount },
    };
  } catch (e) {
    console.warn(`jsrepl: AGENT_STATE snapshot dump failed: ${(e as Error).message}`);
    return { keys: [], dump: { ok: false, reason: (e as Error).message } };
  }
}

interface JsreplDetails {
  polyreplLanguage?: "js";
  status?: "ok" | "error";
  ok?: boolean;
  durationMs?: number;
  stateKeys?: string[];
  truncated?: boolean;
  fullPath?: string;
  error?: boolean;
  /** Full envelope kept verbatim for the renderer — never truncated here. */
  envelope?: string;
}

const JSREPL_DESCRIPTION =
  "Execute plain JavaScript via Node.js >= 18 (third language backend). " +
  "Persists AGENT_STATE across turns. Supports top-level await (TLA). " +
  "No new runtime dependencies. Use the `/polyrepl js on` slash command to switch.";

const params = Type.Object({
  code: Type.String({
    description: "JavaScript source to execute. Last expression value is rendered; console.log output is captured.",
  }),
  timeout_ms: Type.Optional(
    Type.Integer({
      minimum: 100,
      maximum: 1_800_000,
      description: "Per-turn timeout in ms (default 120000; min 100; max 1800000 = 30 min).",
    }),
  ),
});

export const jsreplTool = {
  name: "jsrepl",
  label: "JavaScript REPL",
  description: JSREPL_DESCRIPTION,
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("js"),
  parameters: params,

  async execute(
    _toolCallId: string,
    paramsObj: { code: string; timeout_ms?: number },
    signal: AbortSignal | undefined,
    _onUpdate: unknown,
    ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown }; ui?: unknown },
  ): Promise<AgentToolResult<unknown>> {
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-CONF-04: pre-aborted signal -> fail fast, no bridge boot (parity with the other five).
    if (signal?.aborted) throw new Error("[CANCELLED] jsrepl turn aborted before start");
    // RF-12: per-turn tool-activation guard (root-aware; idempotent).
    runBuiltinGuard(projectRoot);
    // RF-typesafeai-credential-ts (JS surface): best-effort load of the
    // TYPESAFE_API_KEY from the credential store so the JEV providers see it
    // even when JS is the first backend used in the process. Idempotent.
    try { loadCredentialIntoEnv(); } catch { /* never break the turn on credential I/O */ }
    const timeoutMs = Math.min(Math.max(paramsObj.timeout_ms ?? 120_000, 100), 1_800_000);
    // RF-1103: the turn payload — a script (default) or an executed tool call (onlyTool mode).
    // NOTE: the tool parameter here is `paramsObj` — the module-level `params` is the
    // typebox SCHEMA, not the call arguments.
    const payload = readTurnPayload(paramsObj);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : paramsObj.code;

    const journalPath = journalPathFor(projectRoot);
    try {
      const session = await getSession(projectRoot);
      // RF-XLANG-03: pooled session — merge keys other REPLs wrote since boot
      // (the JSREPL session is NOT respawned between turns). Degrades silently.
      try {
        await session.refreshSharedState({ timeoutMs: 5000 });
      } catch (e) {
        appendEvent(journalPath, {
          event: "shared_state_refresh_failed",
          error: (e as Error).message,
        });
      }
      const startedAt = Date.now();
      // M1 / RF-13 + RF-JSH-17: route the turn through the host-call bridge when RLM is
      // available so JS code can await llm_query/rlm_query mid-turn (Lua/Python parity).
      const rlm = buildSessionRlm(ctx ?? {}, projectRoot);
      // RF-NMCP-005/006: the same host-call channel serves the native MCP surface.
      const mcpHost = createMcpHostCallHandler(getMcpManager(projectRoot));
      const result = payload.kind === "tool"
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
      const durationMs = Date.now() - startedAt;

      // RF-67 / RF-HELPERS-ONCE: consume the SHARED session-scoped [HELPERS]
      // gate — the catalog is offered exactly once per session, whichever
      // backend receives the first call.
      // RF-1114: a tool-mode turn must not consume the one-shot [HELPERS] gate.
      const showHelpers = payload.kind !== "tool" && consumeHelpersSection();
      const helpersCatalog = showHelpers
        ? await session.getHelpersCatalog(15_000).catch(() => "")
        : undefined;

      // Mirrors the pyrepl wiring. Returns null when the gate is closed (graceful
      // degradation: generateContext/generateReflection fall back to NOTICE_NO_LLM).
      // RF-NMCP-024/025: narrative calls are tool-less + deadline-bounded.
      const llmQueryForTurn = narrativeQueryFor(rlm, signal);

      const learningActive = recallLearningActive(projectRoot);
      // RF-2015 (JS surface): the learner CLI is a PYTHON module; the JS session's
      // interpreter is `node`. Resolved once per project root, before both CLI calls.
      let learnerPython: { pythonBin?: string; argvPrefix?: string[] } = {};
      const { card: learningCard } = readLearningState(projectRoot);
      // RF-CONF-13 (RF-751): same proposal gate as Lua/Python and the shared learner pipeline.
      const proactiveProposal = takeProactiveProposal(learningCard, { active: learningActive });
      if (proactiveProposal) {
        const requested = triggerSurfaceMark({
          projectRoot,
          extensionRoot: extensionRootPath,
          signature: proactiveProposal.sig,
        });
        appendEvent(journalPath, {
          event: "proactive_surfaced",
          outcome: requested ? "requested" : "unavailable",
          sig: proactiveProposal.sig,
          source: "ts",
        });
      }

      const turnOutput = buildToolText(result, null);

      // RF-72..RF-76 (JS surface): [CONTEXT] pipeline — read the previous general from
      // AGENT_STATE, run the specific (+merge) sub-LLM analyses and write the new state
      // back BEFORE the snapshot dump so AGENT_STATE.context persists (Memento).
      // Degradation: the previous general is preserved; an explicit notice is shown when
      // none exists. The pipeline NEVER breaks the turn (Fallback).
      let prevCtx: PreviousContext | null = null;
      try {
        const read = await session.execute(buildJsContextReadSnippet(), { timeoutMs: 5000 });
        if (read.ok) prevCtx = parseJsContextReadOutput(read.output);
      } catch {
        prevCtx = null;
      }
      const contextResult = await generateContext(
        {
          input: turnInput,
          output: turnOutput,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.error }),
          durationMs,
        },
        prevCtx,
        llmQueryForTurn,
        undefined,
        "js", // RF-94: language hint — makes the prompt language-aware
        recallLocale(), // RF-IO-15: UI locale
      );
      if (contextResult.state) {
        try {
          await session.execute(buildJsContextWriteSnippet(contextResult.state), { timeoutMs: 5000 });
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
      const contextSection = contextResult.state?.general ?? prevCtx?.general ?? contextResult.notice;
      const { keys: stateKeys, dump } = await persistSnapshotSafe(session, timeoutMs);

      // RF-2003/RF-2008: situation capture + recommendations refresh (learner ON only).
      if (learningActive) {
        const situationResult = await generateSituation(
          { envBody: "", contextGeneral: contextSection, language: "js", ok: result.ok },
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
        // RF-2015 (JS surface): the learner CLI is a PYTHON module. The JS session's
        // interpreter is `node`, so it must never be forwarded here — resolve the
        // Python that carries the learning deps (see src/repl/learner-python.ts).
        learnerPython = await learnerCliOptionsFor(projectRoot, {
          onDegrade: (reason) => appendEvent(journalPath, { event: "learner_python_unresolved", reason }),
        });
        // RF-LEARN-WARM-02: awaits the WARM learner channel (one child per session). The legacy
        // execFileSync path survives only as the documented degradation.
        await runRecommendCli(projectRoot, buildSituationBody(projectRoot), recallLearningTopK(projectRoot), {
          ...learnerPython,
          ...(signal ? { signal } : {}),
          onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
        });
      }
      const situationSection = learningActive ? buildSituationBody(projectRoot) : undefined;
      const recommendedActionsSection = learningActive ? buildRecommendedActionsBody(projectRoot) : undefined;
      const learningSections = learningSectionsFor({
        active: learningActive,
        card: withProactiveProposal(learningCard, proactiveProposal),
        situationBody: situationSection,
        recommendedActionsBody: recommendedActionsSection,
        projectRoot,
      });

      const env = {
        lang: "js" as const,
        node: session.runtimeVersion || "?",
        rep: `${session.interpreterBin} bridge.mjs`.trim(),
        polyrepl: JSREPL_VERSION,
      };

      const reflection = formatReflection(await generateReflection(
        {
          input: turnInput,
          actionKind: payload.kind === "tool" ? "tool" : undefined,
          output: turnOutput,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.error }),
          stateKeys,
          prevStateKeys: lastStateKeys.get(projectRoot),
          durationMs,
          scriptBytes: Buffer.byteLength(turnInput),
          outputBytes: Buffer.byteLength(result.output),
          truncated: false,
          dumpOk: dump.ok,
        },
        llmQueryForTurn,
        "js",
        recallLocale(),
        // RF-typesafeai-any-repl: the Jev gate/escalate/score snippets are PYTHON. The node
        // session evaluated them as JavaScript and every turn degraded to
        // "(Jev unavailable: empty_output)"; the dedicated Python channel fixes the parity.
        createJevPythonChannel(),
        // RF-typesafeai-toggle-reflect: [reinforcement] sourced from Jev when on.
        createJevScoreProvider(createJevPythonChannel()),
      ));

      const envelope = buildEnvelope({
        mcp: mcpSectionForTurn(projectRoot),
        env,
        stateKeys,
        agentVersion: session.agentVersion,
        input: turnInput,
        output: turnOutput,
        helpers: helpersCatalog,
        learning: learningSections.learning,
        situation: learningSections.situation,
        recommendedActions: learningSections.recommendedActions,
        context: contextSection,
        reflection,
        // RF-UX-NODUMP: `dump` stays a PASSED input for wire compatibility across
        // the six backends, but buildEnvelope no longer renders a [DUMP] section.
        // The journal keeps `dumpOk` as before — the outcome never disappears.
        dump,
      });
      lastStateKeys.set(projectRoot, stateKeys);

      // RF-2004: register the (environment, action, SCORE) pair of this turn.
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
            ...learnerPython,
            ...(signal ? { signal } : {}),
            onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
          });
        } else {
          appendEvent(journalPath, { event: "pair_skipped", reason: "no-reinforcement-score" });
        }
      }

      // RF-580/581/582: automatic telemetry + detached consolidation. Never breaks a turn.
      const envelopeBytes = Buffer.byteLength(envelope);
      try {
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
            indexRendered: false,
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
        envelopeBytes,
        // RF-POLY-02 (JS surface): the [DUMP] section is gone, so the snapshot
        // outcome is reported here instead (never lost, just relocated).
        dumpOk: dump.ok,
      });

      if (!result.ok) {
        // jsrepl contract (RF-797): error turns RETURN a structured result — never
        // throw — so the model always gets the envelope with the failure inside.
        return {
          content: [{ type: "text" as const, text: envelope }],
          details: {
            polyreplLanguage: "js" as const,
            ok: false,
            status: "error" as const,
            durationMs,
            stateKeys,
            error: true,
            envelope,
          },
        };
      }

      const truncation = truncateHead(envelope, {
        maxLines: DEFAULT_MAX_LINES,
        maxBytes: DEFAULT_MAX_BYTES,
      }) as unknown as TruncationShape;
      let fullPath: string | undefined;
      if (truncation.truncated) {
        fullPath = `${projectRoot}/.agent/last-full-output.log`;
        const { mkdirSync, writeFileSync } = await import("node:fs");
        mkdirSync(`${projectRoot}/.agent`, { recursive: true });
        writeFileSync(fullPath, envelope, "utf8");
      }
      const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
      const text = buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);
      return {
        content: [{ type: "text" as const, text }],
        details: {
          polyreplLanguage: "js" as const,
          ok: true,
          status: "ok" as const,
          durationMs,
          stateKeys,
          truncated: truncation.truncated === true,
          ...(fullPath ? { fullPath } : {}),
          envelope,
        },
      };
    } catch (e) {
      // Session/boot failure (no Node, bridge crash, restore failure) — reported,
      // never thrown, so the model always gets an actionable message.
      // RF-CONF-07: and journaled, exactly like the other five backends.
      appendEvent(journalPath, {
        event: "session_error",
        backend: "js",
        error: e instanceof Error ? e.message : String(e),
      });
      return {
        content: [{ type: "text" as const, text: `JSREPL: turn failed: ${(e as Error).message}` }],
        details: { polyreplLanguage: "js" as const, ok: false, status: "error", error: true },
      };
    }
  },

  renderCall(args: { code?: string }, _theme: Theme): Component {
    // RF-98: standardized tool header — `<tool> script (<N> bytes)\n`.
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`js script (${bytes} bytes)\n`, 0, 0);
  },

  /** Custom TUI rendering — pyrepl pattern with the [JSREPL] collapsed preview. */
  renderResult(result: AgentToolResult<JsreplDetails>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component {
    const envelope = (result.details as JsreplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "js"),
      1,
      1,
      getMarkdownTheme(),
    );
  },
};

export default jsreplTool;
