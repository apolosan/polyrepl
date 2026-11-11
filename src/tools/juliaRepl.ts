// src/tools/juliaRepl.ts
// RF-JR-21..28: persistent Julia REPL tool — routes through JuliaReplSession
// which keeps a long-lived `julia` process open across tool calls.
//
// RF-JR-91: emits the standard envelope (`## [JULIAREPL]` + [ENV]/[HELPERS]/
// [STATE]/[INPUT]/[OUTPUT]/[END] — [DUMP] retired by RF-UX-NODUMP) so the polyrepl renderer, the
// collapsed preview header, and the agent's view of the turn are all
// consistent with the other backends (Lua/Python/JS). Prior to this fix the
// tool returned raw text and the collapsed preview rendered as `[LUAREPL]`,
// which silently mislabelled Julia turns as Lua.
//
// RF-JR-93: full parity with the jsrepl learner surface — [CONTEXT],
// [SITUATION], [RECOMMENDED_ACTIONS], [LEARNING], [REFLECTION] (with
// [reinforcement]), telemetry and the (environment, action, score) pair.
// Before this fix `/polyrepl learning on` had no effect on this backend.
import { Type } from "typebox";
// RF-WASM-01 (Phase 4): the host runtime is no longer imported for the
// output cap and the markdown theme — the truncation lives in the WASM
// core (with this project's port as the specification) and the theme is
// resolved through the lazy pi-host accessor.
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "../repl/truncate.js";
// PRE-3: one default and one clamp for the six backends.
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { markdownTheme } from "./pi-host.js";
import * as fs from "node:fs";
import * as path from "node:path";
import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { buildEnvelope, buildCollapsedPreview } from "../repl/envelope.js";
// RF-1103: the turn payload seam — a script (default) or an executed tool call (tool-call payload).
import { readTurnPayload } from "../repl/turn-payload.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { resolveExtensionRoot } from "../repl/extension-root.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import {
  buildJuliaContextReadSnippet,
  buildJuliaContextWriteSnippet,
  parseJsContextReadOutput,
} from "../repl/context.js";
import {
  runLearnerPipeline,
  recordLearnerTurn,
  type PreScriptNarrative,
} from "../repl/learner-pipeline.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { getPolyreplVersion } from "../version.js";
import { backendGuidelines } from "./conformance.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import { ensureMcpBroker, waitForMcpBrokerReady } from "../mcp/broker-spawn.js";

const extensionRootPath = resolveExtensionRoot();
/**
 * RF-HELPER-AVAIL: the [HELPERS] catalog must resolve in a production install
 * too. `package.json#files` ships only `dist/`, so the old unconditional
 * `src/julia/helpers.jl` path returned ENOENT and the catalog fell back to
 * "(helpers catalog unavailable)". Prefer `src/` (dev / tests, always fresh)
 * and fall back to the shipped `dist/` copy in production.
 */
function resolveHelpersPath(relative: string): string {
  const source = path.join(extensionRootPath, "src", relative);
  return fs.existsSync(source) ? source : path.join(extensionRootPath, "dist", relative);
}
const HELPERS_PATH = resolveHelpersPath("julia/helpers.jl");

/** RF-JR-68: previous turn's AGENT_STATE keys per projectRoot — reflection evidence. */
const lastStateKeys = new Map<string, string[]>();

/** RF-JR-91: read the AGENT_STATE keys from the canonical snapshot, if any. */
function readAgentStateKeys(snapshotPath: string | null): string[] {
  if (!snapshotPath) return [];
  try {
    const text = fs.readFileSync(snapshotPath, "utf8");
    const parsed = JSON.parse(text);
    const data = parsed && typeof parsed === "object" ? (parsed as { data?: Record<string, unknown> }).data : undefined;
    return data && typeof data === "object" ? Object.keys(data) : [];
  } catch {
    return [];
  }
}

/** RF-JR-91: read the snapshot file size + key count, best-effort. */
function readSnapshotMeta(snapshotPath: string | null): { bytes: number; keyCount: number } | undefined {
  if (!snapshotPath) return undefined;
  try {
    const stat = fs.statSync(snapshotPath);
    const keys = readAgentStateKeys(snapshotPath);
    return { bytes: stat.size, keyCount: keys.length };
  } catch {
    return undefined;
  }
}

/** RF-JR-91: render the helpers catalog (best-effort, cached after first call). */
let cachedHelpersCatalog: string | null = null;
function readHelpersCatalog(): string {
  if (cachedHelpersCatalog !== null) return cachedHelpersCatalog;
  try {
    const text = fs.readFileSync(HELPERS_PATH, "utf8");
    // Extract just the function signatures so the envelope stays compact.
    const lines = text.split(/\r?\n/).filter((l) => /^\s*(function|[a-z_][a-zA-Z0-9_]*\s*\()/.test(l));
    // Keep the full function surface: the helper file grew past the old 30-line
    // cap, which could hide canonical helpers from the one-shot [HELPERS] gate.
    cachedHelpersCatalog = lines.length > 0
      ? lines.map((l) => l.trim()).filter((s) => s.length > 0).slice(0, 120).join("\n")
      : "(no helpers registered)";
  } catch {
    cachedHelpersCatalog = "(helpers catalog unavailable)";
  }
  return cachedHelpersCatalog;
}


/** RF-CONF-02: live AGENT_VERSION per projectRoot (same semantics as ReplSession.agentVersion). */
const agentVersions = new Map<string, number>();
function currentAgentVersion(root: string): number { return agentVersions.get(root) ?? 1; }
function bumpAgentVersion(root: string): void { agentVersions.set(root, currentAgentVersion(root) + 1); }

export const juliaReplTool = {
  name: "juliaRepl",
  label: "Julia REPL",
  description: "Execute Julia code in a persistent Julia REPL.",
  promptSnippet: "Run Julia code in a persistent REPL.",
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("julia"),
  parameters: Type.Object({
    code: Type.String({ description: "Julia source code to execute" }),
    timeout_ms: Type.Optional(Type.Integer({ minimum: 100, maximum: 1_800_000, description: "Execution timeout in milliseconds (default 120000)." })),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; timeout_ms?: number; preNarrative?: PreScriptNarrative },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: {
      cwd?: string;
      sessionManager?: { getSessionId?: () => unknown };
    },
  ): Promise<AgentToolResult<Record<string, unknown>>> {
    if (signal?.aborted) throw new Error("[CANCELLED] julia turn aborted before start");
    // D33/D36: turn-entry timestamp anchors the adaptive narrative budget + host-call budget.
    const turnEntryMs = Date.now();
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: per-turn tool-activation guard (root-aware; idempotent).
    runBuiltinGuard(projectRoot);
    // RF-CONF-12: publish the MCP socket contract before the session spawns (env inheritance).
    // RF-NMCP-029: bounded wait (<= 2 s) so the first MCP frame never races the broker.
    await waitForMcpBrokerReady(ensureMcpBroker(projectRoot));
    const timeoutMs = clampTurnTimeoutMs(params.timeout_ms ?? 120_000);
    // RF-1103: the turn payload — a script (default) or an executed tool call (tool-call payload).
    const payload = readTurnPayload(params);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;

    const { getJuliaSession } = await import("../repl/julia-session.js");
    const session = getJuliaSession(projectRoot);
    const startedAt = Date.now();
    let r: import("../repl/julia-session.js").JuliaExecuteResult;
    try {
      r = payload.kind === "tool"
        ? {
            ok: !payload.tool.isError,
            value: payload.tool.outputText,
            // RF-ANY-18b: the failure text travels in `value` (the [OUTPUT] body);
            // repeating it in `error` made buildToolText render it twice behind a
            // [DUMP][ERROR] trailer. Empty channel == the shell contract.
            error: payload.tool.isError ? "" : undefined,
          }
        : await session.execute(payload.code, timeoutMs, signal);
    } catch (e) {
      // Even on infrastructure failures, render an envelope so the renderer
      // shows the correct ## [JULIAREPL] header (instead of falling back to
      // raw text and being misclassified as LUAREPL).
      // RF-CONF-07: an infrastructure failure MUST reach the journal (AGENTS.md §12 diagnosis path).
      try {
        appendEvent(journalPathFor(projectRoot), {
          event: "session_error",
          backend: "julia",
          error: e instanceof Error ? e.message : String(e),
        });
      } catch { /* journal must never break a turn */ }
      const envelope = buildEnvelope({
        mcp: mcpSectionForTurn(projectRoot),
        env: { lang: "julia", node: process.version.replace(/^v/, ""), rep: "julia", polyrepl: getPolyreplVersion() },
        stateKeys: [],
        agentVersion: currentAgentVersion(projectRoot),
        input: turnInput,
        output: `Julia session error: ${describeError(e)}. Is julia on PATH?`,
        dump: { ok: false as const, reason: "session error" },
      }, { projectRoot });
      // F-REPLCORE-06: an infra-failure envelope is model-facing text too — it
      // goes through the same 50KB/2000-line gate (and its message is clamped).
      const capped = capModelText(envelope, projectRoot);
      return {
        content: [{ type: "text" as const, text: capped.text }],
        details: { backend: "julia", version: "1.10.0", ok: false, error: String(e), envelope },
      };
    }
    const durationMs = Date.now() - startedAt;

    // RF-JR-91: the dump section reports the canonical snapshot path + size so
    // the user always knows where the AGENT_STATE lives on disk.
    const snapshotPath = path.join(projectRoot, ".agent", "snapshots", "agent_state.json");
    const stateKeys = readAgentStateKeys(snapshotPath);
    const prevStateKeys = lastStateKeys.get(projectRoot);
    const dumpMeta = readSnapshotMeta(snapshotPath);
    // RF-UX-NODUMP: the dump payload is still computed and PASSED every turn
    // (accepted input across the six backends); buildEnvelope renders no [DUMP].
    if (r.ok) bumpAgentVersion(projectRoot);
    const dumpSection = r.ok
      ? (dumpMeta && dumpMeta.bytes > 0
          ? { ok: true as const, path: snapshotPath, bytes: dumpMeta.bytes, keyCount: dumpMeta.keyCount }
          : { ok: false as const, reason: "snapshot not present" })
      : { ok: false as const, reason: r.error || "turn failed before snapshot" };

    // RF-JR-93: learner pipeline (context, situation, recommendations,
    // learning, reflection). Degrades gracefully without a sub-LLM/JEV.
    const pipeline = await runLearnerPipeline({
      projectRoot,
      turnEntryMs,
      language: "julia",
      ...(params.preNarrative !== undefined ? { preNarrative: params.preNarrative } : {}),
      code: turnInput,
      actionKind: payload.kind === "tool" ? "tool" : undefined,
      ok: r.ok,
      ...(r.ok ? {} : { error: r.error ?? "unknown" }),
      durationMs,
      rawOutput: r.value,
      stateKeys,
      ...(prevStateKeys ? { prevStateKeys } : {}),
      dumpOk: dumpSection?.ok === true,
      ctx: ctx ?? {},
      signal,
      readContext: async () => {
        const read = await session.execute(buildJuliaContextReadSnippet(), 5000, signal);
        return read.ok ? parseJsContextReadOutput(read.value) : null;
      },
      writeContext: async (state) => {
        await session.execute(buildJuliaContextWriteSnippet(state), 5000, signal);
      },
    });
    lastStateKeys.set(projectRoot, stateKeys);

    const envelope = buildEnvelope({
      mcp: mcpSectionForTurn(projectRoot),
      env: { lang: "julia", node: process.version.replace(/^v/, ""), rep: "julia", polyrepl: getPolyreplVersion() },
      stateKeys,
      agentVersion: currentAgentVersion(projectRoot),
      input: turnInput,
      output: pipeline.turnOutput,
      // RF-67 / RF-HELPERS-ONCE: the [HELPERS] catalog is offered exactly once
      // per session (shared gate re-armed on session_start / session_compact).
      // RF-1114: a tool-mode turn must not consume the one-shot [HELPERS] gate.
      helpers: payload.kind === "tool" ? undefined : consumeHelpersSection() ? readHelpersCatalog() : undefined,
      learning: pipeline.learningSections.learning,
      situation: pipeline.learningSections.situation,
      recommendedActions: pipeline.learningSections.recommendedActions,
      context: pipeline.contextSection,
      reflection: pipeline.reflection,
      dump: dumpSection,
    }, { projectRoot });

    await recordLearnerTurn({
      projectRoot,
      language: "julia",
      code: turnInput,
      ok: r.ok,
      ...(r.ok ? {} : { error: r.error ?? "unknown" }),
      durationMs,
      rawOutput: r.value,
      envelope,
      reflection: pipeline.reflection,
      ...(pipeline.contextGeneral ? { contextGeneral: pipeline.contextGeneral } : {}),
      ...(pipeline.situationFresh ? { situationSection: pipeline.situationFresh } : {}),
      learningActive: pipeline.learningActive,
      signal,
      learnerPython: pipeline.learnerPython,
      dumpOk: dumpSection?.ok === true,
      ctx: ctx ?? {},
    });

    // RF-04: truncate the model-facing text at 50KB / 2000 lines; the full
    // envelope stays in details.envelope and, when truncated, on disk.
    const truncation = truncateHead(envelope, {
      maxLines: DEFAULT_MAX_LINES,
      maxBytes: DEFAULT_MAX_BYTES,
    }) as unknown as TruncationShape;
    let fullPath: string | undefined;
    if (truncation.truncated) {
      fullPath = path.join(projectRoot, ".agent", "last-full-output.log");
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, envelope, "utf8");
    }
    const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
    const text = buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);

    return {
      content: [{ type: "text" as const, text }],
      details: {
        backend: "julia",
        version: "1.10.0",
        ok: r.ok,
        envelope,
        ...(truncation.truncated ? { truncated: true } : {}),
        ...(fullPath ? { fullPath } : {}),
      },
    };
  },

  renderCall(args: { code?: string }, _theme: Theme): Component {
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`julia script (${bytes} bytes)\n`, 0, 0);
  },

  renderResult(
    result: AgentToolResult<Record<string, unknown>>,
    options: ToolRenderResultOptions | undefined,
    _theme: Theme,
  ): Component {
    const envelope =
      (result.details as { envelope?: string } | undefined)?.envelope ??
      result.content.find((c) => c.type === "text")?.text ??
      "";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "julia"),
      1,
      1,
      markdownTheme(),
    );
  },
};
