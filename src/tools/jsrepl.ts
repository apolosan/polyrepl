// RF-99: jsreplTool — third per-language delegate behind polyreplTool.
// Mirrors pyrepl.ts's envelope contract ([ENV]..[END], RF-795): learning-gated
// sections, situation/recommendations, reflection (with a JS execute hook for
// the sub-LLM/Jev bridges), telemetry + journal, and a renderResult that
// collapses to the ## [JSREPL] preview. The delegate drives the REAL session
// API (ReplSession + JsBackend) — regression guard for the field report
//   "polyrepl / JSREPL: turn failed: session.runTurn is not a function".
import {
  type Theme,
  type AgentToolResult,
  type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
// RF-WASM-01 (Phase 4): the host runtime is no longer imported for the
// output cap and the markdown theme — the truncation lives in the WASM
// core (with this project's port as the specification) and the theme is
// resolved through the lazy pi-host accessor.
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../repl/truncate.js";
// PRE-3: one default and one clamp for the six backends.
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { markdownTheme } from "./pi-host.js";
import { buildEnvelope, buildCollapsedPreview } from "../repl/envelope.js";
// RF-1103: the turn payload seam — a script (default) or an executed tool call (tool-call payload).
import { readTurnPayload, toolTurnResult } from "../repl/turn-payload.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import {
  actionTextForTurn,
  runRecordTurnCli,
  parseReinforcementScore,
} from "../repl/learning-v3.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  triggerConsolidationIfLearning,
  stopConsolidationsForTests,
} from "../repl/learning-telemetry.js";
import {
  buildJsContextReadSnippet,
  buildJsContextWriteSnippet,
  parseJsContextReadOutput,
} from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { runHostLlmCall } from "./host-llm-call.js";
import {
  runLearnerPipeline,
  resetLearnerPipelineForTests,
  type PreScriptNarrative,
} from "../repl/learner-pipeline.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { ReplSession } from "../repl/session.js";
import { JsBackend } from "../repl/backend-js.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { backendGuidelines } from "./conformance.js";
import { getPolyreplVersion } from "../version.js";
import { onTurnPromoted } from "../repl/async-mode.js";

const extensionRootPath = resolveExtensionRoot();
// RF-96 alias: no external importer (verified by repo-wide -w grep); used only by the [ENV] line below.
const JSREPL_VERSION: string = getPolyreplVersion();

/** Per-project session pool (one ReplSession per projectRoot, JS backend). */
const sessionByRoot = new Map<string, ReplSession>();
/** RF-68: previous turn's AGENT_STATE keys per projectRoot — reflection evidence. */
const lastStateKeys = new Map<string, string[]>();
/** Per-turn counter keyed by projectRoot::sessionId (telemetry turnIndex). */
const learningTurnCounters = new Map<string, number>();

/** RF-784: test isolation — kill all sessions. */
export function killAllJsReplForTests(): void {
  stopConsolidationsForTests();
  for (const sess of sessionByRoot.values()) {
    try { sess.kill?.(); } catch { /* ignore */ }
  }
  sessionByRoot.clear();
  lastStateKeys.clear();
  // The fire-and-track recommend worker writes into the project root; stop it
  // so a test teardown never races the background writer (ENOTEMPTY).
  resetLearnerPipelineForTests();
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
    paramsObj: { code: string; timeout_ms?: number; preNarrative?: PreScriptNarrative },
    signal: AbortSignal | undefined,
    _onUpdate: unknown,
    ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown }; ui?: unknown },
  ): Promise<AgentToolResult<unknown>> {
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-CONF-04: pre-aborted signal -> fail fast, no bridge boot (parity with the other five).
    if (signal?.aborted) throw new Error("[CANCELLED] jsrepl turn aborted before start");
    // D33/D36: turn-entry timestamp anchors the adaptive narrative budget + host-call budget.
    const turnEntryMs = Date.now();
    // RF-12: per-turn tool-activation guard (root-aware; idempotent).
    runBuiltinGuard(projectRoot);
    // even when JS is the first backend used in the process. Idempotent.
    const timeoutMs = clampTurnTimeoutMs(paramsObj.timeout_ms ?? 120_000);
    // RF-1103: the turn payload — a script (default) or an executed tool call (tool-call payload).
    // NOTE: the tool parameter here is `paramsObj` — the module-level `params` is the
    // typebox SCHEMA, not the call arguments.
    const payload = readTurnPayload(paramsObj);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : paramsObj.code;

    const journalPath = journalPathFor(projectRoot);
    try {
      const session = await getSession(projectRoot);
      // RF-ASYNC-12: a promoted turn keeps this process as its job lane; the next turn gets a fresh one.
      onTurnPromoted(() => {
        if (sessionByRoot.get(projectRoot) === session) sessionByRoot.delete(projectRoot);
        return () => session.kill();
      });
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
        ? toolTurnResult(payload.tool, { singleRender: true })
        : rlm || isMcpEnabled()
        ? await session.execWithHostCalls(
            payload.code,
            async (req) => {
              if (isMcpHostKind(req.kind)) return mcpHost(req);
              if (req.kind !== "llm_query" && req.kind !== "rlm_query") {
                throw new Error(`Unknown HOST_CALL: ${req.kind}`);
              }
              if (!rlm) throw new Error("HOST_CALL llm_query requires the sub-LLM backend (LUAREPL_RLM=0?)");
              // D36 / RF-HOSTCALL-01: one aggregate host-call budget per turn —
              // neither another call nor a retry resets it, and it is ENFORCED
              // whatever the provider does with its timeout. Exhaustion is a
              // call error, never a fabricated result.
              // RF-NMCP-008: the host handler owns the TOOL-ENABLED call shape;
              // runHostLlmCall only enforces the aggregate budget around it.
              return runHostLlmCall(
                { llmQuery: (_prompt, callOpts) => rlm.llmQuery(req.prompt, callOpts) },
                req.prompt,
                { turnEntryMs, ...(signal !== undefined ? { signal } : {}) },
              );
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
      // D25: the shared narrative orchestration owns the context chain (running
      // in parallel with reflection) under one adaptive per-turn deadline.
      // Degradation never breaks the turn (Fallback).
      const turnOutput = buildToolText(result, null);
      const pipeline = await runLearnerPipeline({
        projectRoot,
        turnEntryMs,
        language: "js",
        ...(paramsObj.preNarrative !== undefined ? { preNarrative: paramsObj.preNarrative } : {}),
        code: turnInput,
        actionKind: payload.kind === "tool" ? "tool" : undefined,
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        durationMs,
        rawOutput: result.output,
        ...(result.ok ? { returns: result.returns } : {}),
        // RF-68: best-known current keys (the snapshot below has not run yet).
        stateKeys: lastStateKeys.get(projectRoot) ?? [],
        prevStateKeys: lastStateKeys.get(projectRoot),
        dumpOk: true,
        ctx: ctx ?? {},
        ...(signal ? { signal } : {}),
        readContext: async () => {
          try {
            const read = await session.execute(buildJsContextReadSnippet(), { timeoutMs: 5000 });
            return read.ok ? parseJsContextReadOutput(read.output) : null;
          } catch {
            return null;
          }
        },
        writeContext: async (state) => {
          await session.execute(buildJsContextWriteSnippet(state), { timeoutMs: 5000 });
        },
      });
      const contextSection = pipeline.contextSection;
      const { keys: stateKeys, dump } = await persistSnapshotSafe(session, timeoutMs);

      // D25: [LEARNING] / [SITUATION] / [RECOMMENDED_ACTIONS] bodies come from
      // the shared pipeline (proposal, situation capture and refresh all live
      // there now, under the adaptive per-turn deadline).
      const learningActive = pipeline.learningActive;
      const learningSections = pipeline.learningSections;

      const env = {
        lang: "js" as const,
        node: session.runtimeVersion || "?",
        rep: `${session.interpreterBin} bridge.mjs`.trim(),
        polyrepl: JSREPL_VERSION,
      };

      const reflection = pipeline.reflection;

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
      }, { projectRoot });
      lastStateKeys.set(projectRoot, stateKeys);

      // RF-2004: register the (environment, action, SCORE) pair of this turn.
      if (learningActive) {
        const turnScore = parseReinforcementScore(envelope);
        if (turnScore !== undefined) {
          await runRecordTurnCli(
            projectRoot,
            pipeline.situationFresh,
            actionTextForTurn(pipeline.contextGeneral, turnInput),
            turnScore,
            undefined,
            {
            ...pipeline.learnerPython,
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

      // RF-04 + F-REPLCORE-06: the 50KB / 2000-line gate runs BEFORE the failure
      // return too — a failed turn must not bypass the cap the success path honors.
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
      if (!result.ok) {
        // jsrepl contract (RF-797): error turns RETURN a structured result — never
        // throw — so the model always gets the envelope with the failure inside.
        // RF-ANY-18b: the failure text is rendered once (empty error channel).
        return {
          content: [
            {
              type: "text" as const,
              text: buildToolText({ ok: false, output: baseOutput, error: "" }, truncation, fullPath),
            },
          ],
          details: {
            polyreplLanguage: "js" as const,
            ok: false,
            status: "error" as const,
            durationMs,
            stateKeys,
            error: true,
            truncated: truncation.truncated === true,
            ...(fullPath ? { fullPath } : {}),
            envelope,
          },
        };
      }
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
      // F-REPLCORE-06/07: the boot-failure text is clamped (<=500 chars) and
      // truncated like every other model-facing text. Its SHAPE (raw text, not an
      // envelope) is the open contract question tracked by F-REPLCORE-02.
      const capped = capModelText(`JSREPL: turn failed: ${describeError(e)}`, projectRoot);
      return {
        content: [{ type: "text" as const, text: capped.text }],
        details: {
          polyreplLanguage: "js" as const,
          ok: false,
          status: "error",
          error: true,
          ...(capped.truncated ? { truncated: true } : {}),
          ...(capped.fullPath ? { fullPath: capped.fullPath } : {}),
        },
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
      markdownTheme(),
    );
  },
};

export default jsreplTool;
