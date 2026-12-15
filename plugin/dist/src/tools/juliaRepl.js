// src/tools/juliaRepl.ts
// RF-JR-21..28: persistent Julia REPL tool.
//
// RF-JR-91: emits the standard envelope (`## [JULIAREPL]` + [ENV]/[HELPERS]/
// [STATE]/[INPUT]/[OUTPUT]/[END] — [DUMP] retired by RF-UX-NODUMP) so the polyrepl
// renderer, the collapsed preview header and the agent's view of the turn are all
// consistent with the other backends.
//
// RF-SEAM-04 (PLAN_ASYNC_MODE §6 item 3): the turn sequence is no longer copied
// here — `runBackendTurn` owns it and this module is the language ADAPTER (env
// line, session port, context snippets, helper catalog, UI strings). The deleted
// copy was 294 lines identical to sbclRepl.ts.
import * as fs from "node:fs";
import * as path from "node:path";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { buildJuliaContextReadSnippet, buildJuliaContextWriteSnippet } from "../repl/context.js";
import { asSessionPort } from "../repl/session-port.js";
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { buildEnvelope } from "../repl/envelope.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { ensureMcpBroker, waitForMcpBrokerReady } from "../mcp/broker-spawn.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { runLearnerPipeline } from "../repl/learner-pipeline.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { getPolyreplVersion } from "../version.js";
import { interpreterVersion } from "../repl/interpreter-version.js";
import { backendGuidelines } from "./conformance.js";
import { backendTurnTool } from "./turn-pipeline.js";
const extensionRootPath = resolveExtensionRoot();
/**
 * RF-HELPER-AVAIL: the [HELPERS] catalog must resolve in a production install
 * too. `package.json#files` ships only `dist/`, so prefer `src/` (dev / tests,
 * always fresh) and fall back to the shipped `dist/` copy.
 */
function resolveHelpersPath(relative) {
    const source = path.join(extensionRootPath, "src", relative);
    return fs.existsSync(source) ? source : path.join(extensionRootPath, "dist", relative);
}
const HELPERS_PATH = resolveHelpersPath("julia/helpers.jl");
/** RF-JR-91: render the helpers catalog (best-effort, cached after first call). */
let cachedHelpersCatalog = null;
function readHelpersCatalog() {
    if (cachedHelpersCatalog !== null)
        return cachedHelpersCatalog;
    try {
        const text = fs.readFileSync(HELPERS_PATH, "utf8");
        // Extract just the function signatures so the envelope stays compact.
        const lines = text.split(/\r?\n/).filter((l) => /^\s*(function|[a-z_][a-zA-Z0-9_]*\s*\()/.test(l));
        // Keep the full function surface: the helper file grew past the old 30-line
        // cap, which could hide canonical helpers from the one-shot [HELPERS] gate.
        cachedHelpersCatalog = lines.length > 0
            ? lines.map((l) => l.trim()).filter((s) => s.length > 0).slice(0, 120).join("\n")
            : "(no helpers registered)";
    }
    catch {
        cachedHelpersCatalog = "(helpers catalog unavailable)";
    }
    return cachedHelpersCatalog;
}
/** RF-SEAM-08: the [ENV] line facts, shared by the turn and the infra path. */
function ENV() {
    return {
        lang: "julia",
        julia: interpreterVersion("julia", "julia"),
        rep: "julia",
        polyrepl: getPolyreplVersion(),
    };
}
/** RF-SEAM-08: the `session_error` journal entry for this backend. */
function journalError(projectRoot, error) {
    try {
        appendEvent(journalPathFor(projectRoot), {
            event: "session_error",
            backend: "julia",
            error: error instanceof Error ? error.message : String(error),
        });
    }
    catch { /* the journal must never break a turn */ }
}
/** RF-SEAM-04: the Julia facts — no turn logic lives in this file any more. */
const JULIA_TURN = {
    language: "julia",
    toolName: "juliaRepl",
    toolLabel: "Julia REPL",
    description: "Execute Julia code in a persistent Julia REPL.",
    promptSnippet: "Run Julia code in a persistent REPL.",
    // RF-CONF-05: the SAME guideline set as every other backend.
    promptGuidelines: backendGuidelines("julia"),
    versionHint: "1.10.0",
    providerName: "Julia",
    installHint: "Is julia on PATH?",
    renderCallLabel: "julia script",
    env: ENV,
    openSession: async (projectRoot) => {
        // Dynamic import keeps the Julia session (and its bridge path) out of the
        // extension-load graph (RF-WASM-01 lazy loading), exactly as before.
        const { getJuliaSession } = await import("../repl/julia-session.js");
        return asSessionPort(getJuliaSession(projectRoot), { language: "julia", projectRoot });
    },
    contextReadSnippet: () => buildJuliaContextReadSnippet(),
    contextWriteSnippet: (state) => buildJuliaContextWriteSnippet(state),
    helpersCatalog: readHelpersCatalog,
    // ---- RF-SEAM-08: per-language facts the immutable source contract pins ------
    prepare: async (projectRoot) => {
        runBuiltinGuard(projectRoot);
        await waitForMcpBrokerReady(ensureMcpBroker(projectRoot));
    },
    resolveTimeout: (_raw, params) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
    timeoutHint: "Execution timeout in milliseconds (default 120000).",
    abortGuard: (signal) => {
        if (signal?.aborted)
            throw new Error(`[CANCELLED] julia turn aborted before start`);
    },
    toolTurn: (payload) => ({
        ok: !payload.tool.isError,
        value: payload.tool.outputText,
        error: payload.tool.isError ? "" : undefined,
    }),
    journalSessionError: (projectRoot, error) => {
        try {
            appendEvent(journalPathFor(projectRoot), {
                event: "session_error",
                backend: "julia",
                error: error instanceof Error ? error.message : String(error),
            });
        }
        catch { /* the journal must never break a turn */ }
    },
    envelope: (sections, ctx) => buildEnvelope({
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
    infraFailure: (projectRoot, turnInput, e, liveAgentVersion) => {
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
            output: `Julia session error: ${describeError(e)}. Is julia on PATH?`,
            dump: { ok: false, reason: "session error" },
        }, { projectRoot });
        const capped = capModelText(envelope, projectRoot);
        return { content: [{ type: "text", text: capped.text }], details: { backend: "julia", version: "1.10.0", ok: false, error: String(e), envelope } };
    },
    runLearner: (args) => runLearnerPipeline(args),
};
export const juliaReplTool = backendTurnTool(JULIA_TURN);
