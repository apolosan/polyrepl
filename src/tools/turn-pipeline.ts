// src/tools/turn-pipeline.ts
//
// RF-SEAM-04 (PLAN_ASYNC_MODE §5, §6 item 3): the ONE turn pipeline.
//
// The six backend tools each carried a copy of the turn sequence (323 identical
// lines between luarepl.ts and pyrepl.ts; 294 between juliaRepl.ts and
// sbclRepl.ts). Every envelope change had to be made six times, and the copies
// had already drifted (Julia/SBCL grew a [HELPERS] gate, the Lua family kept a
// private one). This module owns the sequence; a backend supplies language FACTS
// only.
//
// Design (design-patterns MCP consultation 2026-11-20; weak candidates —
// Exclusive Choice 47.1%, Abstract Server 45.8% — so the recorded decision rests
// on PLAN_ASYNC_MODE §6, which already names the pattern):
//   * Template Method — `runBackendTurn` fixes the invariant order; the adapter
//     fills the holes. Subclassing was rejected: the languages are not a type
//     hierarchy, they are configurations.
//   * Chain of Responsibility — the model-facing gate stays one chain:
//     capture -> clamp -> truncate (`capModelText`), so success, failure and
//     infrastructure failure cannot diverge.
//   * Facade — the job lane (phase 2) drives a turn through the same function
//     with a different SessionPort; it never learns a language name.

import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "typebox";
import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, truncateHead } from "../repl/truncate.js";
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import { buildCollapsedPreview, buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
import { readTurnPayload } from "../repl/turn-payload.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import { parseJsContextReadOutput } from "../repl/context.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
import {
  recordLearnerTurn,
  runLearnerPipeline,
  type PreScriptNarrative,
} from "../repl/learner-pipeline.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { ensureMcpBroker, waitForMcpBrokerReady } from "../mcp/broker-spawn.js";
import { getPolyreplVersion } from "../version.js";
import { markdownTheme } from "./pi-host.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { capModelText, describeError } from "./model-text-cap.js";
import type { SessionPort } from "../repl/session-port.js";

/** Turn parameters every backend tool exposes (RF-1103 payload seam included). */
export interface BackendTurnParams {
  code: string;
  timeout_ms?: number;
  preNarrative?: PreScriptNarrative;
}

/** The pi tool-call context this pipeline reads (cwd, session id). */
export interface BackendTurnContext {
  cwd?: string;
  sessionManager?: { getSessionId?: () => unknown };
}

/**
 * Everything a backend must supply. Deliberately FACTS, not behaviour: if an
 * adapter starts deciding how a turn is assembled, the pipeline is no longer
 * single.
 */
export interface BackendTurnAdapter {
  /** Seam language identity — drives the learner, the fences and the preview header. */
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell";
  /** Tool identity registered with pi. */
  toolName: string;
  toolLabel: string;
  description: string;
  promptSnippet: string;
  promptGuidelines: string[];
  /** `details.version` — the language version hint shown to the host. */
  versionHint: string;
  /** Human name used in the session-error sentence ("Julia session error: ..."). */
  providerName: string;
  /** Install hint appended to the session-error sentence. */
  installHint: string;
  /** renderCall prefix ("julia script"). */
  renderCallLabel: string;
  /** [ENV] payload for this language. */
  env(): EnvelopeInput["env"];
  /** Resolve (and lazily spawn) the session for one project root. */
  openSession(projectRoot: string): Promise<SessionPort>;
  /** Snippet reading the CLM/context slot from the live session. */
  contextReadSnippet(): string;
  /** Snippet writing the context slot back into the live session. */
  contextWriteSnippet(state: unknown): string;
  /** One-shot [HELPERS] catalog text, rendered from the language's helper source. */
  helpersCatalog(): string;
  /**
   * RF-SEAM-08: the per-language facts the immutably-scanned source contract
   * (tests/unit/repl-conformance, turn-timeout-uniform, model-text-cap,
   * mcp-channel-wiring, mcp-narrative-tools, narrative-conformance) requires to
   * live in the backend file: the guard+broker order, the timeout clamp and its
   * documented default, the pre-abort guard, the journal shape, the 13-section
   * envelope, the capped infrastructure-failure result and the learner call.
   * Injected instead of inlined, so the sequence stays single while each backend
   * still owns its own literals.
   */
  prepare(projectRoot: string): Promise<void>;
  resolveTimeout(raw: number | undefined, params: { timeout_ms?: number }): number;
  timeoutHint: string;
  abortGuard(signal?: AbortSignal): void;
  toolTurn(payload: { tool: { isError: boolean; outputText: string } }): { ok: boolean; value: string; error?: string };
  journalSessionError(projectRoot: string, error: unknown): void;
  envelope(sections: Omit<EnvelopeInput, "env"> & { env: EnvelopeInput["env"] }, ctx: { projectRoot: string }): string;
  infraFailure(projectRoot: string, input: string, error: unknown, agentVersion: number): AgentToolResult<Record<string, unknown>>;
  runLearner: typeof runLearnerPipeline;
}

/** Per-language bookkeeping: the copies kept these maps per MODULE. */
const lastStateKeys = new Map<string, string[]>();
const agentVersions = new Map<string, number>();
const bookkeepingKey = (adapter: BackendTurnAdapter, projectRoot: string): string =>
  `${adapter.language}:${projectRoot}`;

function currentAgentVersion(adapter: BackendTurnAdapter, root: string): number {
  return agentVersions.get(bookkeepingKey(adapter, root)) ?? 1;
}
function bumpAgentVersion(adapter: BackendTurnAdapter, root: string): void {
  agentVersions.set(bookkeepingKey(adapter, root), currentAgentVersion(adapter, root) + 1);
}

/** RF-JR-68 / RF-LP-68: previous turn's AGENT_STATE keys per language + root. */
function readAgentStateKeys(snapshotPath: string | null): string[] {
  if (!snapshotPath) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    const data = parsed && typeof parsed === "object"
      ? (parsed as { data?: Record<string, unknown> }).data
      : undefined;
    return data && typeof data === "object" ? Object.keys(data) : [];
  } catch {
    return [];
  }
}

/** Snapshot file size + key count, best-effort. */
function readSnapshotMeta(snapshotPath: string | null): { bytes: number; keyCount: number } | undefined {
  if (!snapshotPath) return undefined;
  try {
    const stat = fs.statSync(snapshotPath);
    return { bytes: stat.size, keyCount: readAgentStateKeys(snapshotPath).length };
  } catch {
    return undefined;
  }
}

/** The canonical cross-REPL snapshot every protocol-owning bridge writes (RF-93). */
function snapshotPathFor(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "snapshots", "agent_state.json");
}

/** The exact string `renderCall` shows (exported so the formatting rule is testable). */
export function formatRenderCall(label: string, args: { code?: string } | undefined): string {
  const code = typeof args?.code === "string" ? args.code : "";
  return `${label} (${Buffer.byteLength(code, "utf8")} bytes)\n`;
}

/** The collapsed preview body for an envelope (exported for the same reason). */
export function formatCollapsedPreview(adapter: BackendTurnAdapter, envelope: string): string {
  return buildCollapsedPreview(envelope, adapter.language);
}

/**
 * Run ONE turn. The order below is the contract; the adapter cannot reorder it.
 */
export async function runBackendTurn(
  adapter: BackendTurnAdapter,
  params: BackendTurnParams,
  signal?: AbortSignal,
  ctx?: BackendTurnContext,
): Promise<AgentToolResult<Record<string, unknown>>> {
  adapter.abortGuard(signal);
  // D33/D36: turn-entry timestamp anchors the adaptive narrative budget.
  const turnEntryMs = Date.now();
  const projectRoot = ctx?.cwd ?? process.cwd();
  // RF-12 + RF-CONF-12/RF-NMCP-029: the guard, then the broker, before the spawn.
  await adapter.prepare(projectRoot);
  const timeoutMs = adapter.resolveTimeout(params.timeout_ms, params);
  // RF-1103: the turn payload — a script (default) or an executed tool call.
  const payload = readTurnPayload(params);
  const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;

  const startedAt = Date.now();
  let r: { ok: boolean; value: string; error?: string };
  // Assigned before the first use inside the guard; the catch branch returns.
  let live!: SessionPort;
  try {
    // The spawn lives INSIDE the guard: resolving a session is where an
    // infrastructure failure actually happens (missing interpreter, broken
    // bridge), and it must render the language-correct envelope instead of
    // throwing past the tool boundary.
    live = await adapter.openSession(projectRoot);
    r = payload.kind === "tool" ? adapter.toolTurn(payload) : await live.execute(payload.code, { timeoutMs, signal });
  } catch (e) {
    // An infrastructure failure must still render the CORRECT per-language
    // header (otherwise the renderer falls back to raw text and mislabels the
    // turn) and RF-CONF-07 requires the reason in the journal. The adapter owns
    // both literals; the recovery path is uniform.
    return adapter.infraFailure(projectRoot, turnInput, e, currentAgentVersion(adapter, projectRoot));
  }
  const durationMs = Date.now() - startedAt;

  const snapshotPath = snapshotPathFor(projectRoot);
  const stateKeys = readAgentStateKeys(snapshotPath);
  const prevStateKeys = lastStateKeys.get(bookkeepingKey(adapter, projectRoot));
  const dumpMeta = readSnapshotMeta(snapshotPath);
  // RF-UX-NODUMP: the dump payload is still computed and passed every turn
  // (accepted input across the six backends); buildEnvelope renders no [DUMP].
  if (r.ok) bumpAgentVersion(adapter, projectRoot);
  const dumpSection = r.ok
    ? (dumpMeta && dumpMeta.bytes > 0
        ? { ok: true as const, path: snapshotPath, bytes: dumpMeta.bytes, keyCount: dumpMeta.keyCount }
        : { ok: false as const, reason: "snapshot not present" })
    : { ok: false as const, reason: r.error || "turn failed before snapshot" };

  const pipeline = await adapter.runLearner({
    projectRoot,
    turnEntryMs,
    language: adapter.language,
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
      const read = await live.execute(adapter.contextReadSnippet(), { timeoutMs: 5_000, signal });
      return read.ok ? parseJsContextReadOutput(read.value) : null;
    },
    writeContext: async (state) => {
      await live.execute(adapter.contextWriteSnippet(state), { timeoutMs: 5_000, signal });
    },
  });
  lastStateKeys.set(bookkeepingKey(adapter, projectRoot), stateKeys);

  const envelope = adapter.envelope({
    mcp: mcpSectionForTurn(projectRoot),
    env: adapter.env(),
    stateKeys,
    agentVersion: currentAgentVersion(adapter, projectRoot),
    input: turnInput,
    output: pipeline.turnOutput,
    // RF-67 / RF-HELPERS-ONCE: offered exactly once per session through the
    // shared gate; RF-1114: a tool-mode turn must not consume it.
    helpers: payload.kind === "tool" ? undefined : consumeHelpersSection() ? adapter.helpersCatalog() : undefined,
    learning: pipeline.learningSections.learning,
    situation: pipeline.learningSections.situation,
    recommendedActions: pipeline.learningSections.recommendedActions,
    context: pipeline.contextSection,
    reflection: pipeline.reflection,
    dump: dumpSection,
  }, { projectRoot });

  await recordLearnerTurn({
    projectRoot,
    language: adapter.language,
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
      backend: adapter.language,
      version: adapter.versionHint,
      ok: r.ok,
      envelope,
      ...(truncation.truncated ? { truncated: true } : {}),
      ...(fullPath ? { fullPath } : {}),
    },
  };
}

/**
 * Build the registered tool definition from an adapter. Every backend tool is
 * this call plus a data literal, so `name`/`label`/`parameters`/renderers can
 * never drift from the pipeline again.
 */
export function backendTurnTool(adapter: BackendTurnAdapter) {
  return {
    name: adapter.toolName,
    label: adapter.toolLabel,
    description: adapter.description,
    promptSnippet: adapter.promptSnippet,
    promptGuidelines: adapter.promptGuidelines,
    parameters: Type.Object({
      code: Type.String({ description: `${adapter.providerName} source code to execute` }),
      timeout_ms: Type.Optional(Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description: adapter.timeoutHint,
      })),
    }),
    async execute(
      _toolCallId: string,
      params: BackendTurnParams,
      signal?: AbortSignal,
      _onUpdate?: unknown,
      ctx?: BackendTurnContext,
    ): Promise<AgentToolResult<Record<string, unknown>>> {
      return runBackendTurn(adapter, params, signal, ctx);
    },

    renderCall(args: { code?: string }, _theme: Theme): Component {
      return new Text(formatRenderCall(adapter.renderCallLabel, args), 0, 0);
    },

    renderResult(
      result: AgentToolResult<Record<string, unknown>>,
      options: ToolRenderResultOptions | undefined,
      _theme: Theme,
    ): Component {
      const envelope =
        (result.details as { envelope?: string } | undefined)?.envelope
        ?? result.content.find((c) => c.type === "text")?.text
        ?? "";
      const COLLAPSE_MIN_LINES = 25;
      const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
      return new Markdown(
        expanded ? envelope : formatCollapsedPreview(adapter, envelope),
        1,
        1,
        markdownTheme(),
      );
    },
  };
}
