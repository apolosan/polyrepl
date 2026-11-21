// RF-99: jsreplTool — third per-language delegate behind polyreplTool.
// Mirrors pyrepl.ts's envelope contract ([ENV]..[END], RF-795): learning-gated
// sections, situation/recommendations, reflection (with a JS execute hook for
// the sub-LLM/Jev bridges), telemetry + journal, and a renderResult that
// collapses to the ## [JSREPL] preview. The delegate drives the REAL session
// API (ReplSession + JsBackend) — regression guard for the field report
//   "polyrepl / JSREPL: turn failed: session.runTurn is not a function".

// RF-WASM-01 (Phase 4): the host runtime is no longer imported for the
// output cap and the markdown theme — the truncation lives in the WASM
// core (with this project's port as the specification) and the theme is
// resolved through the lazy pi-host accessor.
// PRE-3: one default and one clamp for the six backends.
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
// RF-1103: the turn payload seam — a script (default) or an executed tool call (tool-call payload).
import { toolTurnResult, type ToolTurn } from "../repl/turn-payload.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { stopConsolidationsForTests } from "../repl/learning-telemetry.js";
import {
  buildJsContextReadSnippet,
  buildJsContextWriteSnippet,
  parseJsContextReadOutput,
} from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { runHostLlmCall } from "./host-llm-call.js";
import { runLearnerPipeline, resetLearnerPipelineForTests } from "../repl/learner-pipeline.js";
import { createMcpHostCallHandler, isMcpHostKind } from "../mcp/host-calls.js";
import { getMcpManager, isMcpEnabled } from "../mcp/runtime.js";
import { ReplSession } from "../repl/session.js";
import { asOptionsSessionPort, type SessionPort } from "../repl/session-port.js";
import { backendTurnTool, resetTurnPipelineForTests, type BackendTurnAdapter, type TurnResult } from "./turn-pipeline.js";
import { JsBackend } from "../repl/backend-js.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../repl/truncate.js";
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
  resetTurnPipelineForTests();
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

const JSREPL_DESCRIPTION =
  "Execute plain JavaScript via Node.js >= 18 (third language backend). " +
  "Persists AGENT_STATE across turns. Supports top-level await (TLA). " +
  "No new runtime dependencies. Use the `/polyrepl js on` slash command to switch.";


/** The raw pooled session behind each port: hooks need the session API the port does not expose. */
const rawBySession = new WeakMap<SessionPort, ReplSession>();
const rawOf = (port: SessionPort): ReplSession => rawBySession.get(port)!;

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

const JS_TURN: BackendTurnAdapter = {
  language: "js",
  toolName: "jsrepl",
  toolLabel: "JavaScript REPL",
  description: JSREPL_DESCRIPTION,
  promptSnippet: "Execute JavaScript in a persistent Node.js REPL (direct invocation; prefer polyrepl).",
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("js"),
  codeDescription: "JavaScript source to execute. Last expression value is rendered; console.log output is captured.",
  versionHint: "?",
  providerName: "JavaScript",
  installHint: "",
  renderCallLabel: "js script",
  env: () => ({ lang: "js", node: process.version.replace(/^v/, ""), rep: "node bridge.mjs", polyrepl: JSREPL_VERSION }),
  envFor: (port) => {
    const session = rawOf(port);
    return {
      lang: "js" as const,
      node: session.runtimeVersion || "?",
      rep: `${session.interpreterBin} bridge.mjs`.trim(),
      polyrepl: JSREPL_VERSION,
    };
  },
  openSession: async (projectRoot) => {
    const session = await getSession(projectRoot);
    const port = asOptionsSessionPort(session, { language: "js", projectRoot });
    rawBySession.set(port, session);
    return port;
  },
  contextReadSnippet: () => buildJsContextReadSnippet(),
  contextWriteSnippet: (state) => buildJsContextWriteSnippet(state as never),
  helpersCatalog: () => "",
  // RF-67 / RF-HELPERS-ONCE: the catalog comes from the live session, once per session.
  helpersFor: (port) => rawOf(port).getHelpersCatalog(15_000).catch(() => ""),
  // RF-12: per-turn tool-activation guard (root-aware; idempotent).
  prepare: async (projectRoot: string) => {
    runBuiltinGuard(projectRoot);
  },
  // PRE-3: one default and one clamp for the six backends.
  resolveTimeout: (_raw: number | undefined, params: { timeout_ms?: number }) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
  timeoutHint: "Per-turn timeout in ms (default 120000; min 100; max 1800000 = 30 min).",
  // RF-CONF-04: pre-aborted signal -> fail fast, no bridge boot (parity with the other five).
  abortGuard: (signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error("[CANCELLED] jsrepl turn aborted before start");
  },
  beforeTurn: async (port, c) => {
    const session = rawOf(port);
    // RF-ASYNC-12: a promoted turn keeps this process as its job lane; the next turn gets a fresh one.
    onTurnPromoted(() => {
      if (sessionByRoot.get(c.projectRoot) === session) sessionByRoot.delete(c.projectRoot);
      return () => session.kill();
    });
    // RF-XLANG-03: pooled session — merge keys other REPLs wrote since boot (degrades silently).
    await session.refreshSharedState({ timeoutMs: 5000 });
  },
  // NOTE: the tool parameter is `c.params` — never the typebox schema.
  runScript: async (port, c) => {
    const session = rawOf(port);
    // M1 / RF-13 + RF-JSH-17: route the turn through the host-call bridge when RLM is
    // available so JS code can await llm_query/rlm_query mid-turn (Lua/Python parity).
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
  // RF-03/RF-795: persist AGENT_STATE every turn (dump failure never fails the turn).
  snapshotTurn: async (port, c) => {
    const session = rawOf(port);
    const { keys, dump } = await persistSnapshotSafe(session, c.timeoutMs);
    return { stateKeys: keys, dump, agentVersion: session.agentVersion, remember: true };
  },
  outputFor: (result) => buildToolText((result.meta as { raw: SessionTurn }).raw, null),
  // RF-04 + F-REPLCORE-06: the 50KB / 2000-line gate runs BEFORE the failure text is built — a failed
  // turn must not bypass the cap the success path honors.
  truncateEnvelope: (envelope: string) =>
    truncateHead(envelope, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES }) as unknown as TruncationShape,
  toolText: (c) => {
    const result = c.result;
    if (!result.ok) {
      // jsrepl contract (RF-797): error turns RETURN a structured result — never throw.
      // RF-ANY-18b: the failure text is rendered once (empty error channel).
      return buildToolText({ ok: false, output: c.baseOutput, error: "" }, c.truncation, c.fullPath);
    }
    return buildToolText({ ok: true, output: c.baseOutput, returns: [] }, c.truncation, c.fullPath);
  },
  buildDetails: (c) => ({
    polyreplLanguage: "js" as const,
    ok: c.ok,
    status: c.ok ? ("ok" as const) : ("error" as const),
    durationMs: c.durationMs,
    stateKeys: c.stateKeys,
    ...(c.ok ? {} : { error: true }),
    truncated: c.truncated,
    ...(c.fullPath ? { fullPath: c.fullPath } : {}),
    envelope: c.envelope,
  }),
  journalSessionError: (projectRoot: string, error: unknown) => {
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "session_error",
        backend: "js",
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
  infraFailure: (projectRoot: string, _turnInput: string, e: unknown) => {
    // Session/boot failure (no Node, bridge crash, restore failure) — reported, never thrown, so the
    // model always gets an actionable message. RF-CONF-07: and journaled like the other five backends.
    appendEvent(journalPathFor(projectRoot), {
      event: "session_error",
      backend: "js",
      error: e instanceof Error ? e.message : String(e),
    });
    // F-REPLCORE-06/07: the boot-failure text is clamped (<=500 chars) and truncated like every other
    // model-facing text. Its SHAPE (raw text, not an envelope) is the open F-REPLCORE-02 question.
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
  },
  runLearner: (args: Parameters<typeof runLearnerPipeline>[0]) => runLearnerPipeline(args),
};

export const jsreplTool = backendTurnTool(JS_TURN);

export default jsreplTool;
