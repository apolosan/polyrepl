// Lua backend tool module — rendered through the consolidated `polyrepl` tool (RF-99);
// this module is no longer registered with pi on its own.
//
// RF-SEAM-04 (5_STAGE_PLAN stage 5): the turn sequence lives in `runBackendTurn`; this module is the
// Lua ADAPTER — the pooled fresh-session-per-turn lifecycle, the host-call lane, the base64 context
// read-back and the throw contract (RF-07) that Lua and Python keep.
//
// `renderResult` returns a `Markdown` component whose theme is wired to `markdownTheme()`. The theme's
// `highlightCode` delegates to `cli-highlight`, so the `[INPUT]` fence in the envelope (language: "lua")
// is rendered as Lua syntax-highlighted code in the TUI.
import { Markdown } from "@earendil-works/pi-tui";
// RF-WASM-01 (Phase 4): the theme is resolved through the lazy pi-host accessor.
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../repl/truncate.js";
// PRE-3: one default and one clamp for the six backends.
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { markdownTheme } from "./pi-host.js";
import { buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
// RF-1103: the turn payload seam — a script (default) or an executed tool call (tool-call payload).
import { toolTurnResult, type ToolTurn } from "../repl/turn-payload.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { stopConsolidationsForTests } from "../repl/learning-telemetry.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  parseContextReadOutput,
} from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { ReplSession, TurnSessionPool } from "../repl/session.js";
import { asOptionsSessionPort, type SessionPort } from "../repl/session-port.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { runHostLlmCall } from "./host-llm-call.js";
import { runLearnerPipeline, resetLearnerPipelineForTests, type PreScriptNarrative } from "../repl/learner-pipeline.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { capModelText } from "./model-text-cap.js";
import { backendGuidelines } from "./conformance.js";
import { backendTurnTool, resetTurnPipelineForTests, type BackendTurnAdapter, type TurnResult } from "./turn-pipeline.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { getPolyreplVersion } from "../version.js";
// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as LUAREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const LUAREPL_VERSION: string = getPolyreplVersion();
/** D38/D39: managed rollover pool — one ready/pre-warm slot per root.
 *  Fresh session per turn (RF-03): the used interpreter is never reused;
 *  the replacement pre-warms in the background and its tree termination
 *  is confirmed before the pool entry is evicted. */
const sessionPool = new TurnSessionPool({
  createSession: (projectRoot) => new ReplSession(projectRoot),
});
// RF-67 / RF-HELPERS-ONCE: the SHARED session-scoped [HELPERS] gate (consumed by the pipeline).
// Re-exported for backwards compatibility with existing importers/tests.
export { setHelpersSectionVisible, consumeHelpersSection } from "../repl/helpers-gate.js";
/** Tests: clear singletons (kill any live subprocesses) between tmpdirs.
 *  Awaits the bounded termination of every tracked session (D39). */
export async function resetSessionsForTests(): Promise<void> {
  stopConsolidationsForTests();
  await sessionPool.reset();
  resetTurnPipelineForTests();
  // The fire-and-track recommend worker and the detached consolidation writer
  // both write into the project root; stop them so a test teardown never races
  // a background writer (ENOTEMPTY).
  resetLearnerPipelineForTests();
}
async function getSession(projectRoot: string): Promise<ReplSession> {
  return (await sessionPool.getSession(projectRoot)) as ReplSession;
}

/** The pooled session behind each port: hooks need the session API the port does not expose. */
const rawBySession = new WeakMap<SessionPort, ReplSession>();
const rawOf = (port: SessionPort): ReplSession => rawBySession.get(port)!;
/** Ports whose turn rendered the [HELPERS] catalog (telemetry `index_rendered`). */
const helpersShown = new WeakSet<SessionPort>();

type SessionTurn = Awaited<ReturnType<ReplSession["execute"]>>;

/** The session's own result, carried through the pipeline in `meta.raw` for the [OUTPUT] text. */
function toTurnResult(raw: SessionTurn): TurnResult {
  return {
    ok: raw.ok,
    value: raw.output,
    ...(raw.ok ? { returns: raw.returns } : { error: raw.error }),
    meta: { raw },
  };
}

const LUA_TURN: BackendTurnAdapter = {
  language: "lua",
  toolName: "luarepl",
  toolLabel: "Lua REPL",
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
  codeDescription: "Lua script to execute in this turn. State between turns: global table AGENT_STATE.",
  versionHint: LUAREPL_VERSION,
  providerName: "Lua",
  installHint: "",
  renderCallLabel: "lua script",
  env: () => ({ lua: "?", rep: "lua -i", polyrepl: LUAREPL_VERSION } as unknown as EnvelopeInput["env"]),
  // RF-CONF-03: this tool is the Lua surface; pyrepl owns the Python ENV shape.
  envFor: (port) => {
    const session = rawOf(port);
    return { lua: session.runtimeVersion, rep: `${session.interpreterBin || "lua"} -i`, polyrepl: LUAREPL_VERSION } as unknown as EnvelopeInput["env"];
  },
  // F-REPLCORE-02a (jev D5): the interpreter bootstrap lives INSIDE the try that owns the session
  // cleanup, so a failed start still runs the cleanup. A boot failure keeps escaping as an exception.
  openSession: async (projectRoot) => {
    let bootstrap: ReplSession | undefined;
    try {
      bootstrap = await getSession(projectRoot);
      const port = asOptionsSessionPort(bootstrap, { language: "lua", projectRoot });
      rawBySession.set(port, bootstrap);
      return port;
    } catch (err) {
      // RF-REPLCORE-02a: the cleanup guards the unassigned session.
      try { bootstrap?.kill(); } catch {}
      throw err;
    }
  },
  contextReadSnippet: () => buildContextReadSnippet(),
  contextWriteSnippet: (state) => buildContextWriteSnippet(state as never),
  parseContextRead: (output) => parseContextReadOutput(output),
  helpersCatalog: () => "",
  // RF-66/RF-67: catalog text comes from the Lua helper registry itself.
  helpersFor: async (port) => {
    const catalog = await rawOf(port).getHelpersCatalog();
    helpersShown.add(port);
    return catalog;
  },
  // RF-12: invariant — no agent turn runs with builtins active. Thread the session root so the
  // guard reads the SAME state the command wrote.
  prepare: async (projectRoot: string) => {
    runBuiltinGuard(projectRoot);
  },
  resolveTimeout: (_raw: number | undefined, params: { timeout_ms?: number }) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
  timeoutHint:
    "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
    "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
    "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
  // RF-09: pre-aborted signal -> fail fast, no spawn.
  abortGuard: (signal?: AbortSignal) => {
    if (signal?.aborted) {
      throw new Error("[CANCELLED] luarepl turn aborted before start");
    }
  },
  // RF-XLANG-05: a pooled Lua session must see the latest values other REPLs committed.
  beforeTurn: async (port) => {
    await rawOf(port).refreshSharedState({ timeoutMs: 5000 });
  },
  // M1 / RF-13: route the turn through the host-call bridge when RLM is available.
  runScript: async (port, c) => {
    const session = rawOf(port);
    // RF-94: extracted to buildSessionRlm() (src/repl/rlm-wiring.ts) so the gate + construction is unit-testable.
    const rlm = buildSessionRlm(c.ctx ?? {}, c.projectRoot);
    // RF-NMCP-005/006: the same host-call channel serves the native MCP surface.
    const mcpHost = createMcpHostCallHandler(getMcpManager(c.projectRoot));
    const raw = rlm || isMcpEnabled()
      ? await session.execWithHostCalls(
          c.code,
          async (req) => {
            if (isMcpHostKind(req.kind)) return mcpHost(req);
            if (req.kind !== "llm_query" && req.kind !== "rlm_query") {
              throw new Error(`Unknown HOST_CALL: ${req.kind}`);
            }
            if (!rlm) throw new Error("HOST_CALL llm_query requires the sub-LLM backend (LUAREPL_RLM=0?)");
            // D36 / RF-HOSTCALL-01: one aggregate host-call budget per turn — neither another call nor a
            // retry resets it, and it is ENFORCED whatever the provider does with its timeout.
            // RF-NMCP-008: the host handler owns the TOOL-ENABLED call shape;
            // runHostLlmCall only enforces the aggregate budget around it.
            return runHostLlmCall(
              { llmQuery: (_prompt, callOpts) => rlm.llmQuery(req.prompt, callOpts) },
              req.prompt,
              { turnEntryMs: c.turnEntryMs, ...(c.signal !== undefined ? { signal: c.signal } : {}) },
            );
          },
          { timeoutMs: c.timeoutMs, signal: c.signal },
        )
      : await session.execute(c.code, { timeoutMs: c.timeoutMs, signal: c.signal });
    return toTurnResult(raw);
  },
  toolTurn: (payload: { tool: ToolTurn }) => toTurnResult(toolTurnResult(payload.tool, { singleRender: true })),
  // RF-68: best-known current keys; the learner sees the previous turn's keys, `[]` when there are none.
  learnerArgs: (_port, c) => ({ prevStateKeys: c.prevStateKeys ?? [] }),
  // Memento: dump ALWAYS at end of turn (Restriction 11 / §10).
  snapshotTurn: async (port, c) => {
    const session = rawOf(port);
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(c.timeoutMs, 5000) });
      session.agentVersion++;
      return {
        stateKeys: (snap.keys as string[]) ?? [],
        dump: { ok: true as const, ...snap } as never,
        agentVersion: session.agentVersion,
      };
    } catch (err) {
      return {
        stateKeys: [],
        dump: { ok: false as const, reason: err instanceof Error ? err.message : String(err) },
        agentVersion: session.agentVersion,
      };
    }
  },
  outputFor: (result) => buildToolText((result.meta as { raw: SessionTurn }).raw, null),
  recordExtras: (port) => ({ indexRendered: helpersShown.delete(port) }),
  // RF-07: error propagated as exception -> isError: true in the LLM. F-REPLCORE-06: the envelope is
  // capped BEFORE the throw, so a failed turn cannot bypass the 50KB/2000-line gate.
  rejectFailure: (envelope: string, projectRoot: string): never => {
    throw new Error(capModelText(envelope, projectRoot).text);
  },
  buildDetails: (c) => ({
    status: "ok",
    returns: c.result.returns,
    durationMs: c.durationMs,
    stateKeys: c.stateKeys,
    truncated: c.truncated,
    ...(c.fullPath ? { fullPath: c.fullPath } : {}),
    envelope: c.envelope, // full envelope, used by renderResult for Markdown rendering
  }),
  // RF-45/RF-48: collapsed is display-only; the Lua TUI keeps its own Markdown options.
  renderMarkdown: (text: string) => new Markdown(text, 1, 0, markdownTheme(), undefined, { renderLatex: false }),
  truncateEnvelope: (envelope: string) =>
    truncateHead(envelope, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES }) as unknown as TruncationShape,
  release: async (port) => {
    const bootstrap = port ? rawBySession.get(port) : undefined;
    // D38: managed rollover — the snapshot is already written (Memento order kept). Evict the used
    // session, await the confirmed termination of its process tree, and provision the tracked pre-warm
    // for the next turn. The completed turn's interpreter is NEVER reused.
    if (bootstrap && port) {
      try {
        await sessionPool.rollover(port.projectRoot, bootstrap);
      } catch {
        /* termination is best-effort; the turn outcome stands */
      }
    }
    // RF-REPLCORE-02a: safe on an undefined bootstrap AND on a rolled-over session (terminate() already
    // cleared its child, so this is a no-op safety net, never a second kill).
    try { bootstrap?.kill(); } catch {}
  },
  journalSessionError: (projectRoot: string, error: unknown) => {
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "session_error",
        backend: "lua",
        error: error instanceof Error ? error.message : String(error),
      });
    } catch { /* the journal must never break a turn */ }
  },
  envelope: (sections: Omit<EnvelopeInput, "env"> & { env: EnvelopeInput["env"] }, ctx: { projectRoot: string }) => buildEnvelope({
    mcp: sections.mcp,
    env: sections.env,
    stateKeys: sections.stateKeys,
    agentVersion: sections.agentVersion,
    input: sections.input,
    output: sections.output,
    helpers: sections.helpers,
    learning: sections.learning,
    situation: sections.situation,
    recommendedActions: sections.recommendedActions,
    context: sections.context,
    reflection: sections.reflection,
    dump: sections.dump,
  }, ctx),
  // RF-CONF-07: an infrastructure failure (no interpreter, crash on boot) must reach the journal;
  // the throw contract (RF-07) is preserved.
  infraFailure: (projectRoot: string, _turnInput: string, err: unknown): never => {
    appendEvent(journalPathFor(projectRoot), {
      event: "session_error",
      backend: "lua",
      error: err instanceof Error ? err.message : String(err),
    });
    void mcpSectionForTurn;
    throw err;
  },
  runLearner: (args: Parameters<typeof runLearnerPipeline>[0]) => runLearnerPipeline(args),
};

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

const luaPipelineTool = backendTurnTool(LUA_TURN);

/** The tool keeps its historical typed `execute` result (every caller reads `content[0].text` and `details`). */
export const luareplTool = luaPipelineTool as unknown as Omit<typeof luaPipelineTool, "execute"> & {
  execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number; preNarrative?: PreScriptNarrative },
    signal?: AbortSignal,
    onUpdate?: unknown,
    ctx?: { cwd?: string; modelRegistry?: unknown; model?: unknown; sessionManager?: { getSessionId?: () => unknown } },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: LuareplDetails }>;
};
