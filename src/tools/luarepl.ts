// Lua backend tool module — rendered through the consolidated `polyrepl` tool (RF-99);
// this module is no longer registered with pi on its own.
//
// `renderResult` returns a `Markdown` component (from `@earendil-works/pi-tui`)
// whose theme is wired to `markdownTheme()` (from `@earendil-works/pi-coding-agent`).
// The theme's `highlightCode` delegates to `cli-highlight`, so the `[INPUT]`
// fence in our envelope (language: "lua") is rendered as Lua syntax-highlighted
// code in the TUI. The rest of the envelope sections render as monospace text.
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
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import {
  actionTextForTurn,
  parseReinforcementScore,
  runRecordTurnCli,
} from "../repl/learning-v3.js";
import {
  appendTelemetryIfLearning,
  buildTelemetryRecord,
  resolveSessionId,
  stopConsolidationsForTests,
  triggerConsolidationIfLearning,
} from "../repl/learning-telemetry.js";

import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  parseContextReadOutput,
} from "../repl/context.js";
import {
  buildContextRegisterSnippet,
  deriveContextFromScript,
} from "../repl/context-store.js";
import { appendEvent } from "../repl/journal.js";
import { ReplSession, TurnSessionPool } from "../repl/session.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { runHostLlmCall } from "./host-llm-call.js";
import {
  runLearnerPipeline,
  resetLearnerPipelineForTests,
  type PreScriptNarrative,
} from "../repl/learner-pipeline.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { capModelText } from "./model-text-cap.js";
import { backendGuidelines } from "./conformance.js";
import { getPolyreplVersion } from "../version.js";
// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as LUAREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const LUAREPL_VERSION: string = getPolyreplVersion();
// Resolved once so triggerSurfaceMark() in the v3 learner pipeline receives the same
// path the extension would resolve on its own. resolveExtensionRoot fails loudly when
// it cannot find the package root.
const extensionRootPath = resolveExtensionRoot();
/** D38/D39: managed rollover pool — one ready/pre-warm slot per root.
 *  Fresh session per turn (RF-03): the used interpreter is never reused;
 *  the replacement pre-warms in the background and its tree termination
 *  is confirmed before the pool entry is evicted. */
const sessionPool = new TurnSessionPool({
  createSession: (projectRoot) => new ReplSession(projectRoot),
});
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
/** Tests: clear singletons (kill any live subprocesses) between tmpdirs.
 *  Awaits the bounded termination of every tracked session (D39). */
export async function resetSessionsForTests(): Promise<void> {
  stopConsolidationsForTests();
  await sessionPool.reset();
  lastStateKeys.clear();
  // The fire-and-track recommend worker and the detached consolidation writer
  // both write into the project root; stop them so a test teardown never races
  // a background writer (ENOTEMPTY).
  resetLearnerPipelineForTests();
}
async function getSession(projectRoot: string): Promise<ReplSession> {
  return (await sessionPool.getSession(projectRoot)) as ReplSession;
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
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("lua"),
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
    _toolCallId: string,
    params: { code: string; timeout_ms?: number; preNarrative?: PreScriptNarrative },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string; modelRegistry?: unknown; model?: unknown; sessionManager?: { getSessionId?: () => unknown } },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: LuareplDetails }> {
    // RF-09: pre-aborted signal -> fail fast, no spawn
    if (signal?.aborted) {
      throw new Error("[CANCELLED] luarepl turn aborted before start");
    }
    // D33/D36: turn-entry timestamp anchors the adaptive narrative budget + host-call budget.
    const turnEntryMs = Date.now();
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: invariant — no agent turn runs with builtins active. Thread the
    // session root so the guard reads the SAME state the command wrote.
    runBuiltinGuard(projectRoot);
    const timeoutMs = clampTurnTimeoutMs(params.timeout_ms ?? 120_000);
    // RF-1103: the turn payload — a script (default) or an executed tool call (tool-call payload).
    const payload = readTurnPayload(params);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;


    const t0 = Date.now();
    // F-REPLCORE-02a (jev D5): the interpreter bootstrap lives INSIDE the try that
    // owns the session cleanup, so a failed start still runs the `finally`. The
    // throw contract is unchanged — a boot failure keeps escaping as an exception
    // (F-REPLCORE-02 unification is jev D4/D7: not implemented).
    let bootstrap: ReplSession | undefined;
    try {
      bootstrap = await getSession(projectRoot);
      const session = bootstrap;
    // RF-66/RF-67: catalog text comes from the Lua helper registry itself
    let helpersCatalog: string | undefined;
    const prevStateKeys: string[] = lastStateKeys.get(projectRoot) ?? [];
    // RF-1114: a tool-mode turn must NOT consume the one-shot [HELPERS] gate — the
    // catalog describes REPL helpers and the gate is re-armed only on
    // session_start/session_compact, so consuming it here would disarm it for the
    // whole session.
    if (payload.kind !== "tool" && consumeHelpersSection()) {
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
    let result: Awaited<ReturnType<typeof session.execute>>;
    try {
      result = payload.kind === "tool"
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
    } catch (err) {
      // RF-CONF-07: an infrastructure failure (no interpreter, crash on boot) must reach
      // the journal; the throw contract (RF-07) is preserved.
      appendEvent(`${projectRoot}/.agent/events.log`, {
        event: "session_error",
        backend: "lua",
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
    const durationMs = Date.now() - t0;
    const journalPath = `${projectRoot}/.agent/events.log`;
    // D25: the shared narrative orchestration owns the context chain (running
    // in parallel with reflection) under one adaptive per-turn deadline. The
    // snapshot dump below still runs after the pipeline, so the freshly
    // written AGENT_STATE.context persists (Memento).
    const pipeline = await runLearnerPipeline({
      projectRoot,
      turnEntryMs,
      language: "lua",
      ...(params.preNarrative !== undefined ? { preNarrative: params.preNarrative } : {}),
      code: turnInput,
      actionKind: payload.kind === "tool" ? "tool" : undefined,
      ok: result.ok,
      ...(result.ok ? {} : { error: result.error }),
      durationMs,
      rawOutput: result.output,
      ...(result.ok ? { returns: result.returns } : {}),
      // RF-68: best-known current keys (the snapshot below has not run yet).
      stateKeys: lastStateKeys.get(projectRoot) ?? [],
      prevStateKeys,
      dumpOk: true,
      ctx: ctx ?? {},
      ...(signal ? { signal } : {}),
      readContext: async () => {
        try {
          const read = await session.execute(buildContextReadSnippet(), { timeoutMs: 5000 });
          return read.ok ? parseContextReadOutput(read.output) : null;
        } catch {
          return null;
        }
      },
      writeContext: async (state) => {
        await session.execute(buildContextWriteSnippet(state), { timeoutMs: 5000 });
      },
    });
    const contextSection = pipeline.contextSection;
    // RF-207/208/209: register the execution context in AGENT_STATE under a
    // mnemonic key derived from the action's intent. Match-based update:
    // a similar existing entry is updated in place (no duplicate). The body
    // is the executed script (compacted — preview + hash survive; full text
    // never enters AGENT_STATE). Errors here NEVER break the turn.
    try {
      const derived = deriveContextFromScript(turnInput, {
        language: "lua",
        durationMs,
      });
      const regSnippet = buildContextRegisterSnippet(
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
      scriptBytes: Buffer.byteLength(turnInput),
      outputBytes: Buffer.byteLength(result.output)
    });
    // RF-06: ALL keys surface in the envelope (Restriction 11 / §10);
    // the previous `.slice(0, 20)` hid audit data. No arbitrary cap.
    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    if (dump.ok) lastStateKeys.set(projectRoot, stateKeys);
    // D25: [LEARNING] / [SITUATION] / [RECOMMENDED_ACTIONS] bodies come from
    // the shared pipeline (proposal, situation capture and refresh all live
    // there now, under the adaptive per-turn deadline).
    const learningActive = pipeline.learningActive;
    const learningSections = pipeline.learningSections;
    const learnerOpts = pipeline.learnerPython;
    const envelope = buildEnvelope({
      mcp: mcpSectionForTurn(projectRoot),
      // RF-CONF-03: this tool is the Lua surface; pyrepl owns the Python ENV shape.
      env: { lua: session.runtimeVersion, rep: `${session.interpreterBin || "lua"} -i`, polyrepl: LUAREPL_VERSION },
      stateKeys,
      agentVersion: session.agentVersion,
      input: turnInput,
      output: buildToolText(result, null),
      helpers: helpersCatalog,
      context: contextSection,
      learning: learningSections.learning,
      situation: learningSections.situation,
      recommendedActions: learningSections.recommendedActions,
      // RF-CONF-01: the Memento outcome is a SECTION in every backend, not a journal-only flag.
      dump: dump as Parameters<typeof buildEnvelope>[0]["dump"],
      reflection: pipeline.reflection,
    }, { projectRoot });
    // RF-2004: register the (environment, action, SCORE) pair of this turn. The score is the
    // [reinforcement] [score:+/-N] value carried by the reflection; it is MANDATORY and is
    // rejected by the Python validator when absent or outside [-10, +10] (RNF-2008). Mirrors
    // pyrepl.ts and jsrepl.ts so the LUAREPL execute path closes the par-data loop on every turn.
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
            pythonBin: learnerOpts.pythonBin,
            argvPrefix: learnerOpts.argvPrefix,
            ...(signal ? { signal } : {}),
            onError: (info) => appendEvent(journalPath, { event: "learner_cli_failed", ...info }),
          },
        );
      } else {
        appendEvent(journalPath, { event: "pair_skipped", reason: "no-reinforcement-score" });
      }
    }
    if (!result.ok) {
      // RF-07: error propagated as exception -> isError: true in the LLM.
      // F-REPLCORE-06: the throw used to happen BEFORE the 50KB/2000-line gate,
      // so a failed turn with a huge output reached the model untruncated.
      throw new Error(capModelText(envelope, projectRoot).text);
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
          script: turnInput,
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
      // D38: managed rollover — the snapshot above is already written
      // (Memento order kept). Evict the used session, await the confirmed
      // termination of its process tree, and provision the tracked pre-warm
      // for the next turn. The completed turn's interpreter is NEVER reused.
      if (bootstrap) {
        try {
          await sessionPool.rollover(projectRoot, bootstrap);
        } catch {
          /* termination is best-effort; the turn outcome stands */
        }
      }
      // RF-REPLCORE-02a (jev D5): the cleanup guards the unassigned session —
      // safe on an undefined bootstrap AND on a rolled-over session (terminate()
      // already cleared its child, so this is a no-op safety net, never a second kill).
      try { bootstrap?.kill(); } catch {}
    }
  },
  /**
   * Custom TUI rendering for the tool result. Renders the envelope as a
   * Markdown document so the `[INPUT]` ```lua fence is syntax-highlighted
   * (via `cli-highlight`). Falls back to the truncated content text when the
   * envelope is missing in details.
   */
  renderResult(result: AgentToolResult<LuareplDetails>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component {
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
      markdownTheme(),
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
