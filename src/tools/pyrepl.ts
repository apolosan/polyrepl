// Python backend tool module (M3b: Jupyter kernel via bridge.py) — rendered through the consolidated
// `polyrepl` tool (RF-99); this module is no longer registered with pi on its own.
//
// RF-SEAM-04 (5_STAGE_PLAN stage 5): the turn sequence lives in `runBackendTurn`; this module is the
// Python ADAPTER — the pooled fresh-session-per-turn lifecycle, the host-call lane, the capability
// index and libs [ENV] segment that only Python has, and the throw contract (RF-07) shared with Lua.
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../repl/truncate.js";
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
import { toolTurnResult, type ToolTurn } from "../repl/turn-payload.js";
import { capModelText } from "./model-text-cap.js";
import { formatLibsSegment, readLibsManifest } from "../repl/libs-segment.js";
import {
  KNOWN_PACKS,
  extractCapabilities,
  packsFromCatalog,
  resolveHelpersPayload,
  suggestHelperForError,
} from "../repl/capabilities.js";
import { recallLocale } from "../i18n/index.js";
import { resolveSessionId } from "../repl/learning-telemetry.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  parseContextReadOutput,
} from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { runHostLlmCall } from "./host-llm-call.js";
import { runLearnerPipeline, resetLearnerPipelineForTests, type PreScriptNarrative } from "../repl/learner-pipeline.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { ReplSession, TurnSessionPool } from "../repl/session.js";
import { asOptionsSessionPort, type SessionPort } from "../repl/session-port.js";
import { PythonBackend } from "../repl/backend-python.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { backendGuidelines } from "./conformance.js";
import { backendTurnTool, resetTurnPipelineForTests, type BackendTurnAdapter, type TurnResult } from "./turn-pipeline.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { getPolyreplVersion } from "../version.js";

// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as PYREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const PYREPL_VERSION: string = getPolyreplVersion();
/** D38/D39: managed rollover pool — one ready/pre-warm slot per root.
 *  Fresh session per turn (RF-03): the used interpreter is never reused;
 *  the replacement pre-warms in the background and its tree termination
 *  is confirmed before the pool entry is evicted. */
const sessionPool = new TurnSessionPool({
  createSession: (projectRoot) => new ReplSession(projectRoot, new PythonBackend()),
});
// RF-67 / RF-HELPERS-ONCE: the SHARED session-scoped [HELPERS] gate (consumed by the pipeline).
// Re-exported for backwards compatibility with existing importers/tests.
export { setHelpersSectionVisible, consumeHelpersSection } from "../repl/helpers-gate.js";

/** Tests: clear singletons (kill any live subprocesses) between tmpdirs.
 *  Awaits the bounded termination of every tracked session (D39). */
export async function resetSessionsForTests(): Promise<void> {
  await sessionPool.reset();
  resetTurnPipelineForTests();
  // The fire-and-track recommend worker (and the uv probe it may spawn) writes into
  // the project root; stop it so a test teardown never races the background writer
  // (ENOTEMPTY). jsrepl/shellrepl already do this — the seam stays identical.
  resetLearnerPipelineForTests();
}

async function getSession(projectRoot: string): Promise<ReplSession> {
  return (await sessionPool.getSession(projectRoot)) as ReplSession;
}

/** The pooled session behind each port: hooks need the session API the port does not expose. */
const rawBySession = new WeakMap<SessionPort, ReplSession>();
const rawOf = (port: SessionPort): ReplSession => rawBySession.get(port)!;

/** Per-turn helper facts the hooks share: the registry behind the error-time suggestion and `index_rendered`. */
interface PyHelpersTurn { registry: string[]; rendered: boolean }
const helpersTurn = new WeakMap<SessionPort, PyHelpersTurn>();

type SessionTurn = Awaited<ReturnType<ReplSession["execute"]>>;

/** The session's own result, carried through the pipeline in `meta` for the [OUTPUT] text and the caps fingerprint. */
function toTurnResult(raw: SessionTurn, input: string): TurnResult {
  return {
    ok: raw.ok,
    value: raw.output,
    ...(raw.ok ? { returns: raw.returns } : { error: raw.error }),
    meta: { raw, input },
  };
}

const PY_TURN: BackendTurnAdapter = {
  language: "python",
  toolName: "pyrepl",
  toolLabel: "Python REPL",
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
  codeDescription: "Python script to execute in this turn. State between turns: dict AGENT_STATE in the kernel globals.",
  versionHint: PYREPL_VERSION,
  providerName: "Python",
  installHint: "",
  renderCallLabel: "python script",
  env: () => ({ lang: "python" as const, py: "?", ipykernel: "?", jc: "?", zmq: "?", rep: "python", polyrepl: PYREPL_VERSION }),
  // Build the Python-shaped [ENV] line. S14: what the kernel can import RIGHT NOW (advisory manifest
  // written by the Python probe).
  envFor: (port) => {
    const session = rawOf(port);
    const libsSegment = formatLibsSegment(readLibsManifest(port.projectRoot));
    return session.pyBoot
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
  },
  // F-REPLCORE-02a (jev D5): the interpreter bootstrap lives INSIDE the try that owns the session
  // cleanup, so a failed start still runs the cleanup. A boot failure keeps escaping as an exception.
  openSession: async (projectRoot) => {
    let bootstrap: ReplSession | undefined;
    try {
      bootstrap = await getSession(projectRoot);
      const port = asOptionsSessionPort(bootstrap, { language: "python", projectRoot });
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
  // RF-501/P-03/P-04/P-06: the [HELPERS] section carries EITHER the bulk catalog (default, one-shot per
  // session) OR the compact index (POLYREPL_CAPS_INDEX=1|on|always). The index re-arms per turn only in
  // `always` mode; the bulk never re-arms per turn.
  helpersAlways: async (port, c) => {
    const session = rawOf(port);
    const capsMode = (process.env.POLYREPL_CAPS_INDEX ?? "").toLowerCase();
    const indexEnabled = capsMode === "1" || capsMode === "on" || capsMode === "true" || capsMode === "always";
    const indexEveryTurn = capsMode === "always";
    let bulk: string | undefined;
    if (c.gateOpen || (indexEnabled && indexEveryTurn)) {
      try {
        bulk = await session.getHelpersCatalog();
      } catch {
        bulk = undefined;
      }
    }
    let payload: string | undefined;
    if (indexEnabled) {
      payload =
        bulk !== undefined
          ? resolveHelpersPayload(bulk, { mode: "index", packs: packsFromCatalog(bulk), locale: recallLocale(port.projectRoot) })
          : resolveHelpersPayload("", { mode: "index", packs: KNOWN_PACKS, locale: recallLocale(port.projectRoot) });
    } else {
      payload = bulk;
    }
    helpersTurn.set(port, {
      registry: bulk ? [...bulk.matchAll(/helpers\.([a-z_]+)\.([A-Za-z_]\w*)/g)].map((mm) => `${mm[1]}.${mm[2]}`) : [],
      rendered: payload !== undefined,
    });
    return payload;
  },
  // RF-12: per-turn tool-activation guard (root-aware; idempotent).
  prepare: async (projectRoot: string) => {
    runBuiltinGuard(projectRoot);
  },
  resolveTimeout: (_raw: number | undefined, params: { timeout_ms?: number }) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
  timeoutHint:
    "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
    "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
    "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
  abortGuard: (signal?: AbortSignal) => {
    if (signal?.aborted) {
      throw new Error("[CANCELLED] pyrepl turn aborted before start");
    }
  },
  // RF-XLANG-03 (Python surface): a pooled kernel must see keys another REPL published since boot.
  // Fills ONLY missing keys; a failure degrades into the journal.
  beforeTurn: async (port) => {
    await rawOf(port).refreshSharedState({ timeoutMs: 5000 });
  },
  // RF-94 + RF-NMCP-005/006: the sub-LLM and the native MCP host-call surface are built BEFORE the turn
  // so Python scripts can call llm_query/rlm_query and mcp.* mid-turn (RF-88 CMD resume path).
  runScript: async (port, c) => {
    const session = rawOf(port);
    const rlm = buildSessionRlm(c.ctx ?? {}, c.projectRoot);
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
    return toTurnResult(raw, c.code);
  },
  toolTurn: (payload: { tool: ToolTurn }) =>
    toTurnResult(toolTurnResult(payload.tool, { singleRender: true }), payload.tool.inputText),
  // RF-68 + RF-2015: the learner CLI runs under THIS session's interpreter (same deps as the turn).
  learnerArgs: (port, c) => {
    const session = rawOf(port);
    return {
      prevStateKeys: c.prevStateKeys ?? [],
      learnerPython: {
        pythonBin: session.interpreterBin || undefined,
        argvPrefix: session.interpreterArgv.slice(1),
      },
    };
  },
  // Memento: dump at end of turn (Restriction 11 / §10).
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
  // RF-520/RF-506 (R1): the error-time suggestion (only when POLYREPL_CAPS_SUGGEST=1 — defaults ship off).
  outputFor: (result, _learner, port) => {
    const raw = (result.meta as { raw: SessionTurn }).raw;
    const text = buildToolText(raw, null);
    const helperSuggestion =
      process.env.POLYREPL_CAPS_SUGGEST === "1" && !result.ok
        ? suggestHelperForError(text, helpersTurn.get(port)?.registry ?? [])
        : null;
    return helperSuggestion ? `${text}\n${helperSuggestion}` : text;
  },
  // RF-520/RF-506 (R1): capability fingerprint and render decision for the journal and the telemetry.
  recordExtras: (port, result, ctx) => {
    const rendered = helpersTurn.get(port)?.rendered ?? false;
    helpersTurn.delete(port);
    // RF-SESSION-ID: pi hands the real session over `sessionManager`, never over a phantom `sessionId` field.
    const identity = resolveSessionId(ctx, process.pid);
    return {
      indexRendered: rendered,
      turnEvent: {
        caps: extractCapabilities((result.meta as { input: string }).input),
        indexRendered: rendered,
        session: identity.session,
      },
    };
  },
  // RF-07 throw contract kept; F-REPLCORE-06: the envelope is capped BEFORE the throw, so a failed turn
  // cannot bypass the 50KB/2000-line gate.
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
    envelope: c.envelope,
  }),
  truncateEnvelope: (envelope: string) =>
    truncateHead(envelope, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES }) as unknown as TruncationShape,
  release: async (port) => {
    const bootstrap = port ? rawBySession.get(port) : undefined;
    // D38: managed rollover — the snapshot above is already written (Memento order kept). Evict the used
    // session, await the confirmed termination of its process tree, and provision the tracked pre-warm
    // for the next turn. The completed turn's interpreter is NEVER reused.
    if (bootstrap && port) {
      try {
        await sessionPool.rollover(port.projectRoot, bootstrap);
      } catch {
        /* termination is best-effort; the turn outcome stands */
      }
    }
    // RF-REPLCORE-02a (jev D5): safe on an undefined bootstrap AND on a rolled-over session.
    try { bootstrap?.kill(); } catch {}
  },
  journalSessionError: (projectRoot: string, error: unknown) => {
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "session_error",
        backend: "python",
        error: error instanceof Error ? error.message : String(error),
      });
    } catch { /* the journal must never break a turn */ }
  },
  // RNF-2010: the learning sections come from ONE decision point (the shared pipeline's learningSections).
  envelope: (sections: Omit<EnvelopeInput, "env"> & { env: EnvelopeInput["env"] }, ctx: { projectRoot: string }) => {
    const learningSections = {
      learning: sections.learning,
      situation: sections.situation,
      recommendedActions: sections.recommendedActions,
    };
    return buildEnvelope({
      mcp: sections.mcp,
      env: sections.env,
      stateKeys: sections.stateKeys,
      agentVersion: sections.agentVersion,
      input: sections.input,
      output: sections.output,
      helpers: sections.helpers,
      learning: learningSections.learning,
      situation: learningSections.situation,
      recommendedActions: learningSections.recommendedActions,
      context: sections.context,
      reflection: sections.reflection,
      dump: sections.dump,
    }, ctx);
  },
  // RF-CONF-07: infra failure reaches the journal; the throw contract (RF-07) stays.
  infraFailure: (projectRoot: string, _turnInput: string, err: unknown): never => {
    appendEvent(journalPathFor(projectRoot), {
      event: "session_error",
      backend: "python",
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  },
  runLearner: (args: Parameters<typeof runLearnerPipeline>[0]) => runLearnerPipeline(args),
};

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

const pyPipelineTool = backendTurnTool(PY_TURN);

/** The tool keeps its historical typed `execute` result (every caller reads `content[0].text` and `details`). */
export const pyreplTool = pyPipelineTool as unknown as Omit<typeof pyPipelineTool, "execute"> & {
  execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number; preNarrative?: PreScriptNarrative },
    signal?: AbortSignal,
    onUpdate?: unknown,
    ctx?: { cwd?: string; sessionManager?: { getSessionId?: () => unknown } },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: PyreplDetails }>;
};
