// src/tools/sbclRepl.ts
// RF-LP-21..28: persistent SBCL (Common Lisp) REPL tool.
//
// RF-LP-91: same envelope/header contract as juliaRepl — `## [LISPREPL]` plus
// [ENV]/[HELPERS]/[STATE]/[INPUT]/[OUTPUT]/[END].
//
// RF-SEAM-04 (PLAN_ASYNC_MODE §6 item 3): the duplicated turn sequence is gone;
// this module is the Common Lisp ADAPTER over `runBackendTurn`.
import * as fs from "node:fs";
import * as path from "node:path";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { buildSbclContextReadSnippet, buildSbclContextWriteSnippet } from "../repl/context.js";
import { asSessionPort } from "../repl/session-port.js";
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { ensureMcpBroker, waitForMcpBrokerReady } from "../mcp/broker-spawn.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { runLearnerPipeline } from "../repl/learner-pipeline.js";
import { capModelText, describeError } from "./model-text-cap.js";

import { getPolyreplVersion } from "../version.js";
import { interpreterVersion } from "../repl/interpreter-version.js";
import { backendGuidelines } from "./conformance.js";
import { backendTurnTool, type BackendTurnAdapter } from "./turn-pipeline.js";

const extensionRootPath = resolveExtensionRoot();
/**
 * RF-HELPER-AVAIL: same dist/src fallback as juliaRepl — `package.json#files`
 * ships only `dist/`, so a production install must read
 * `dist/sbcl/helpers.lisp` instead of the (absent) `src/` copy.
 */
function resolveHelpersPath(relative: string): string {
  const source = path.join(extensionRootPath, "src", relative);
  return fs.existsSync(source) ? source : path.join(extensionRootPath, "dist", relative);
}
const HELPERS_PATH = resolveHelpersPath("sbcl/helpers.lisp");

/** RF-LP-91: render the helpers catalog (best-effort, cached after first call). */
let cachedHelpersCatalog: string | null = null;
function readHelpersCatalog(): string {
  if (cachedHelpersCatalog !== null) return cachedHelpersCatalog;
  try {
    const text = fs.readFileSync(HELPERS_PATH, "utf8");
    // Extract just the defun signatures so the envelope stays compact.
    const lines = text.split(/\r?\n/).filter((l) => /^\s*\(defun\s+/.test(l));
    // Keep the FULL defun surface: the canonical `helpers.<pack>.<fn>` symbols are
    // appended after the historical bare names, so a 30-line cap silently hid
    // `helpers.sh.has`/`helpers.crypto.sha256` from the one-shot [HELPERS] gate.
    cachedHelpersCatalog = lines.length > 0
      ? lines.map((l) => l.trim()).filter((s) => s.length > 0).slice(0, 120).join("\n")
      : "(no helpers registered)";
  } catch {
    cachedHelpersCatalog = "(helpers catalog unavailable)";
  }
  return cachedHelpersCatalog;
}

/** RF-SEAM-08: the [ENV] line facts, shared by the turn and the infra path. */
function ENV(): EnvelopeInput["env"] {
  return {
    lang: "lisp",
    sbcl: interpreterVersion("sbcl", "sbcl"),
    rep: "sbcl",
    polyrepl: getPolyreplVersion(),
  };
}

/** RF-SEAM-08: the `session_error` journal entry for this backend. */
function journalError(projectRoot: string, error: unknown): void {
  try {
    appendEvent(journalPathFor(projectRoot), {
      event: "session_error",
      backend: "lisp",
      error: error instanceof Error ? error.message : String(error),
    });
  } catch { /* the journal must never break a turn */ }
}

/** RF-SEAM-04: the Common Lisp facts — no turn logic lives in this file any more. */
const SBCL_TURN: BackendTurnAdapter = {
  language: "lisp",
  toolName: "sbclRepl",
  toolLabel: "SBCL REPL",
  description: "Execute Common Lisp code in a persistent SBCL REPL.",
  promptSnippet: "Run Common Lisp code in a persistent SBCL REPL.",
  // RF-CONF-05: the SAME guideline set as every other backend.
  promptGuidelines: backendGuidelines("lisp"),
  versionHint: "2.4.0",
  providerName: "SBCL",
  installHint: "Is sbcl on PATH?",
  renderCallLabel: "lisp script",
  env: ENV,
  openSession: async (projectRoot) => {
    const { getSbclSession } = await import("../repl/sbcl-session.js");
    return asSessionPort(getSbclSession(projectRoot), { language: "lisp", projectRoot });
  },
  contextReadSnippet: () => buildSbclContextReadSnippet(),
  contextWriteSnippet: (state) => buildSbclContextWriteSnippet(state as never),
  helpersCatalog: readHelpersCatalog,
  // ---- RF-SEAM-08: per-language facts the immutable source contract pins ------
  prepare: async (projectRoot: string) => {
    runBuiltinGuard(projectRoot);
    await waitForMcpBrokerReady(ensureMcpBroker(projectRoot));
  },
  resolveTimeout: (_raw: number | undefined, params: { timeout_ms?: number }) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
  timeoutHint: "Execution timeout in milliseconds (default 120000).",
  abortGuard: (signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error(`[CANCELLED] sbcl turn aborted before start`);
  },
  toolTurn: (payload: { tool: { isError: boolean; outputText: string } }) => ({
    ok: !payload.tool.isError,
    value: payload.tool.outputText,
    error: payload.tool.isError ? "" : undefined,
  }),
  journalSessionError: (projectRoot: string, error: unknown) => {
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "session_error",
        backend: "lisp",
        error: error instanceof Error ? error.message : String(error),
      });
    } catch { /* the journal must never break a turn */ }
  },
  envelope: (sections: any, ctx: { projectRoot: string }) => buildEnvelope({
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
  infraFailure: (projectRoot: string, turnInput: string, e: unknown, liveAgentVersion: number) => {
    journalError(projectRoot, e);
    const envelope = buildEnvelope({
      mcp: mcpSectionForTurn(projectRoot),
      env: ENV(),
      stateKeys: [],
      agentVersion: liveAgentVersion,
      input: turnInput,
      helpers: undefined,
      learning: undefined,
      situation: undefined,
      recommendedActions: undefined,
      context: undefined,
      reflection: undefined,
      output: `SBCL session error: ${describeError(e)}. Is sbcl on PATH?`,
      dump: { ok: false as const, reason: "session error" },
    }, { projectRoot });
    const capped = capModelText(envelope, projectRoot);
    return { content: [{ type: "text" as const, text: capped.text }], details: { backend: "lisp", version: "2.4.0", ok: false, error: String(e), envelope } };
  },
  runLearner: (args: Parameters<typeof runLearnerPipeline>[0]) => runLearnerPipeline(args),
};

export const sbclReplTool = backendTurnTool(SBCL_TURN);
