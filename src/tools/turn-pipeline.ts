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
import { Type, type TSchema } from "typebox";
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
  /** Backend-specific parameters declared through `extraParams` (e.g. the shell's unsafe_confirm). */
  [extra: string]: unknown;
}

/** One turn's outcome. `meta` is an opaque channel from `runScript` to the later hooks. */
export interface TurnResult {
  ok: boolean;
  value: string;
  error?: string;
  /** The script's returned values, forwarded to the learner on success (Lua/Python/JS). */
  returns?: string[];
  meta?: Record<string, unknown>;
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
  toolTurn(
    payload: { tool: { isError: boolean; outputText: string } },
    ctx?: { session: SessionPort; projectRoot: string; params: BackendTurnParams },
  ): TurnResult | Promise<TurnResult>;
  journalSessionError(projectRoot: string, error: unknown): void;
  envelope(sections: Omit<EnvelopeInput, "env"> & { env: EnvelopeInput["env"] }, ctx: { projectRoot: string }): string;
  infraFailure(projectRoot: string, input: string, error: unknown, agentVersion: number): AgentToolResult<Record<string, unknown>>;
  runLearner: typeof runLearnerPipeline;

  // ---------------------------------------------------------------------------
  // RF-SEAM-11 / RF-SEAM-13 (5_STAGE_PLAN stage 2): OPTIONAL hooks. An adapter that omits all of them
  // gets the sequence above unchanged. Each hook owns one legacy difference, nothing else.
  // ---------------------------------------------------------------------------
  /** Runs right after the session opens (shared-state refresh). A throw is journaled, never fatal. */
  beforeTurn?(session: SessionPort, ctx: { projectRoot: string }): Promise<void>;
  /** Replaces the plain `session.execute` for a SCRIPT turn (host-call lane). Tool-call turns bypass it. */
  runScript?(session: SessionPort, ctx: ScriptTurnContext): Promise<TurnResult>;
  /** Persist AGENT_STATE after the learner step; supplies keys, dump and AGENT_VERSION instead of the snapshot file. */
  snapshotTurn?(session: SessionPort, ctx: { timeoutMs: number; projectRoot: string; result: TurnResult }): Promise<TurnSnapshot>;
  /** Run `snapshotTurn` BEFORE the learner step so the learner sees this turn's real keys and dump outcome (shell). */
  snapshotBeforeLearner?: boolean;
  /** [ENV] from the live session and the turn result (runtime version, interpreter path, discovery). */
  envFor?(session: SessionPort, result?: TurnResult): EnvelopeInput["env"];
  /** Applies the 50KB / 2000-line gate to the envelope; defaults to `truncateHead` with the shared caps. */
  truncateEnvelope?(envelope: string): TruncationShape;
  /** The `code` parameter description in the tool schema; defaults to "<providerName> source code to execute". */
  codeDescription?: string;
  /** Extra tool parameters merged into the schema next to `code` and `timeout_ms`. */
  extraParams?: Record<string, TSchema>;
  /** Runs after the learner record and before a failed script is rejected. A throw is journaled, never fatal. */
  afterEnvelope?(ctx: { envelope: string; projectRoot: string; result: TurnResult; durationMs: number; stateKeys: string[] }): Promise<void>;
  /** The model-facing `content[0].text`; defaults to the success framing around the (possibly truncated) envelope. */
  toolText?(ctx: ToolTextContext): string;
  /** One-shot [HELPERS] text from the live session. A throw omits the section. */
  helpersFor?(session: SessionPort): Promise<string | undefined>;
  /** The [OUTPUT] body; defaults to the learner's `turnOutput`. */
  outputFor?(result: TurnResult, learner: { turnOutput: string }, session: SessionPort): string;
  /** Builds the TUI Markdown component for a rendered envelope; defaults to padding (1, 1) with the host theme. */
  renderMarkdown?(text: string): Component;
  /** Decodes the context read-back; defaults to the JSON form (Lua and Python use a base64 two-line form). */
  parseContextRead?(output: string): ReturnType<typeof parseJsContextReadOutput>;
  /** Extra / overriding arguments for the learner pipeline (Python's interpreter, Lua's `prevStateKeys: []`). */
  learnerArgs?(session: SessionPort, ctx: { prevStateKeys: string[] | undefined }): Record<string, unknown>;
  /**
   * Like `helpersFor` but called on EVERY turn with the gate state, for a backend whose [HELPERS] section can
   * render without the one-shot gate (Python's capability index). The pipeline consumes the gate for script
   * turns only and reports the outcome in `gateOpen`. Takes precedence over `helpersFor`. A throw omits [HELPERS].
   */
  helpersAlways?(session: SessionPort, ctx: { gateOpen: boolean; payloadKind: "script" | "tool" }): Promise<string | undefined>;
  /** Extra facts for the shared turn recorder: telemetry `index_rendered` and journal `turn` fields. A throw is ignored. */
  recordExtras?(session: SessionPort, result: TurnResult, ctx?: BackendTurnContext): { indexRendered?: boolean; turnEvent?: Record<string, unknown> };
  /** Reject a FAILED script (Lua/Python contract). The adapter owns the literal, so the capped throw stays in its file. */
  rejectFailure?(envelope: string, projectRoot: string): never;
  /** The `details` object the host and the renderer read. */
  buildDetails?(ctx: TurnDetailsContext): Record<string, unknown>;
  /** Always runs once, with the session or undefined when it never opened. A throw is swallowed. */
  release?(session: SessionPort | undefined): Promise<void>;
}

/** What `runScript` needs to enforce ONE aggregate host-call budget per turn (D36). */
export interface ScriptTurnContext {
  code: string;
  timeoutMs: number;
  signal?: AbortSignal;
  turnEntryMs: number;
  projectRoot: string;
  ctx?: BackendTurnContext;
  /** The raw tool-call parameters, including every `extraParams` field. */
  params: BackendTurnParams;
}

export interface ToolTextContext {
  baseOutput: string;
  truncation: TruncationShape;
  fullPath?: string;
  payloadKind: "script" | "tool";
  result: TurnResult;
}

/** The keys, dump section and live AGENT_VERSION a backend reports after persisting its state. */
export interface TurnSnapshot {
  stateKeys: string[];
  dump: NonNullable<EnvelopeInput["dump"]>;
  agentVersion: number;
  /** Store `stateKeys` as the next turn's previous keys even when the dump failed (shell). Default: only when the dump is ok. */
  remember?: boolean;
}

export interface TurnDetailsContext {
  ok: boolean;
  envelope: string;
  stateKeys: string[];
  durationMs: number;
  truncated: boolean;
  fullPath?: string;
  result: TurnResult;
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

/** Tests: clear the per-language bookkeeping (previous keys, AGENT_VERSION) between temp roots. */
export function resetTurnPipelineForTests(): void {
  lastStateKeys.clear();
  agentVersions.clear();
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

  // Assigned inside the guard; `release` receives undefined when the session never opened.
  let live: SessionPort | undefined;
  try {
    return await runOpenedTurn();
  } finally {
    try {
      await adapter.release?.(live);
    } catch {
      /* termination is best-effort; the turn outcome stands */
    }
  }

  async function runOpenedTurn(): Promise<AgentToolResult<Record<string, unknown>>> {
    const startedAt = Date.now();
    let r: TurnResult;
    try {
      // The spawn lives INSIDE the guard: resolving a session is where an
      // infrastructure failure actually happens (missing interpreter, broken
      // bridge), and it must render the language-correct envelope instead of
      // throwing past the tool boundary.
      live = await adapter.openSession(projectRoot);
      if (adapter.beforeTurn) {
        try {
          await adapter.beforeTurn(live, { projectRoot });
        } catch (e) {
          appendEvent(journalPathFor(projectRoot), {
            event: "shared_state_refresh_failed",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
      r = payload.kind === "tool"
        ? await adapter.toolTurn(payload, { session: live, projectRoot, params })
        : adapter.runScript
        ? await adapter.runScript(live, { code: payload.code, timeoutMs, signal, turnEntryMs, projectRoot, ctx, params })
        : await live.execute(payload.code, { timeoutMs, signal });
    } catch (e) {
      // An infrastructure failure must still render the CORRECT per-language
      // header (otherwise the renderer falls back to raw text and mislabels the
      // turn) and RF-CONF-07 requires the reason in the journal. The adapter owns
      // both literals; the recovery path is uniform.
      return adapter.infraFailure(projectRoot, turnInput, e, currentAgentVersion(adapter, projectRoot));
    }
    const session = live;
    const durationMs = Date.now() - startedAt;

    const snapshotPath = snapshotPathFor(projectRoot);
    const prevStateKeys = lastStateKeys.get(bookkeepingKey(adapter, projectRoot));
    // Without `snapshotTurn` the keys come from the canonical snapshot file; with it the learner sees the
    // PREVIOUS turn's keys because the dump runs after the learner step (legacy Lua/Python/JS order).
    let stateKeys = adapter.snapshotTurn ? (prevStateKeys ?? []) : readAgentStateKeys(snapshotPath);
    const dumpMeta = readSnapshotMeta(snapshotPath);
    // RF-UX-NODUMP: the dump payload is still computed and passed every turn
    // (accepted input across the six backends); buildEnvelope renders no [DUMP].
    if (!adapter.snapshotTurn && r.ok) bumpAgentVersion(adapter, projectRoot);
    let dumpSection: NonNullable<EnvelopeInput["dump"]> = r.ok
      ? (dumpMeta && dumpMeta.bytes > 0
          ? { ok: true as const, path: snapshotPath, bytes: dumpMeta.bytes, keyCount: dumpMeta.keyCount }
          : { ok: false as const, reason: "snapshot not present" })
      : { ok: false as const, reason: r.error || "turn failed before snapshot" };

    let agentVersion = currentAgentVersion(adapter, projectRoot);
    let remember = false;
    const takeSnapshot = async (): Promise<void> => {
      try {
        const snap = await adapter.snapshotTurn!(session, { timeoutMs, projectRoot, result: r });
        stateKeys = snap.stateKeys;
        dumpSection = snap.dump;
        agentVersion = snap.agentVersion;
        remember = snap.remember === true;
      } catch (e) {
        stateKeys = [];
        dumpSection = { ok: false as const, reason: e instanceof Error ? e.message : String(e) };
      }
      if (dumpSection.ok || remember) lastStateKeys.set(bookkeepingKey(adapter, projectRoot), stateKeys);
    };
    if (adapter.snapshotTurn && adapter.snapshotBeforeLearner) await takeSnapshot();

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
      ...(r.ok && r.returns ? { returns: r.returns } : {}),
      stateKeys,
      ...(prevStateKeys ? { prevStateKeys } : {}),
      dumpOk: adapter.snapshotTurn && !adapter.snapshotBeforeLearner ? true : dumpSection?.ok === true,
      ...(adapter.learnerArgs ? adapter.learnerArgs(session, { prevStateKeys }) : {}),
      ctx: ctx ?? {},
      signal,
      readContext: async () => {
        try {
          const read = await session.execute(adapter.contextReadSnippet(), { timeoutMs: 5_000, signal, plumbing: true });
          return read.ok ? (adapter.parseContextRead ?? parseJsContextReadOutput)(read.value) : null;
        } catch {
          return null;
        }
      },
      writeContext: async (state) => {
        await session.execute(adapter.contextWriteSnippet(state), { timeoutMs: 5_000, signal, plumbing: true });
      },
    });

    if (adapter.snapshotTurn && !adapter.snapshotBeforeLearner) {
      await takeSnapshot();
    } else if (!adapter.snapshotTurn) {
      lastStateKeys.set(bookkeepingKey(adapter, projectRoot), stateKeys);
    }

    let helpers: string | undefined;
    // RF-67 / RF-HELPERS-ONCE: offered exactly once per session through the shared gate;
    // RF-1114: a tool-mode turn must not consume it.
    const gateOpen = payload.kind !== "tool" && consumeHelpersSection();
    if (adapter.helpersAlways) {
      try {
        helpers = await adapter.helpersAlways(session, { gateOpen, payloadKind: payload.kind === "tool" ? "tool" : "script" });
      } catch {
        helpers = undefined;
      }
    } else if (gateOpen) {
      try {
        helpers = adapter.helpersFor ? await adapter.helpersFor(session) : adapter.helpersCatalog();
      } catch {
        helpers = undefined;
      }
    }

    const envelope = adapter.envelope({
      mcp: mcpSectionForTurn(projectRoot),
      env: adapter.envFor ? adapter.envFor(session, r) : adapter.env(),
      stateKeys,
      agentVersion: adapter.snapshotTurn ? agentVersion : currentAgentVersion(adapter, projectRoot),
      input: turnInput,
      output: adapter.outputFor ? adapter.outputFor(r, pipeline, session) : pipeline.turnOutput,
      helpers,
      learning: pipeline.learningSections.learning,
      situation: pipeline.learningSections.situation,
      recommendedActions: pipeline.learningSections.recommendedActions,
      context: pipeline.contextSection,
      reflection: pipeline.reflection,
      dump: dumpSection,
    }, { projectRoot });

    let extras: { indexRendered?: boolean; turnEvent?: Record<string, unknown> } = {};
    try {
      extras = adapter.recordExtras?.(session, r, ctx) ?? {};
    } catch {
      extras = {};
    }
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
      ...(extras.indexRendered !== undefined ? { indexRendered: extras.indexRendered } : {}),
      ...(extras.turnEvent ? { turnEvent: extras.turnEvent } : {}),
    });

    if (adapter.afterEnvelope) {
      try {
        await adapter.afterEnvelope({ envelope, projectRoot, result: r, durationMs, stateKeys });
      } catch (e) {
        appendEvent(journalPathFor(projectRoot), {
          event: "after_envelope_failed",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    // RF-07: a failed script is REJECTED by the backends that own that contract, after the learner
    // record and BEFORE any truncation bookkeeping, with the capped envelope.
    if (!r.ok && adapter.rejectFailure) adapter.rejectFailure(envelope, projectRoot);

    // RF-04: truncate the model-facing text at 50KB / 2000 lines; the full
    // envelope stays in details.envelope and, when truncated, on disk.
    const truncation = adapter.truncateEnvelope
      ? adapter.truncateEnvelope(envelope)
      : (truncateHead(envelope, {
          maxLines: DEFAULT_MAX_LINES,
          maxBytes: DEFAULT_MAX_BYTES,
        }) as unknown as TruncationShape);
    let fullPath: string | undefined;
    if (truncation.truncated) {
      fullPath = path.join(projectRoot, ".agent", "last-full-output.log");
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, envelope, "utf8");
    }
    const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
    const text = adapter.toolText
      ? adapter.toolText({ baseOutput, truncation, ...(fullPath ? { fullPath } : {}), payloadKind: payload.kind === "tool" ? "tool" : "script", result: r })
      : buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);

    return {
      content: [{ type: "text" as const, text }],
      details: adapter.buildDetails
        ? adapter.buildDetails({
            ok: r.ok,
            envelope,
            stateKeys,
            durationMs,
            truncated: truncation.truncated === true,
            ...(fullPath ? { fullPath } : {}),
            result: r,
          })
        : {
            backend: adapter.language,
            version: adapter.versionHint,
            ok: r.ok,
            envelope,
            ...(truncation.truncated ? { truncated: true } : {}),
            ...(fullPath ? { fullPath } : {}),
          },
    };
  }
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
      code: Type.String({ description: adapter.codeDescription ?? `${adapter.providerName} source code to execute` }),
      timeout_ms: Type.Optional(Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description: adapter.timeoutHint,
      })),
      ...(adapter.extraParams ?? {}),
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
      const text = expanded ? envelope : formatCollapsedPreview(adapter, envelope);
      return adapter.renderMarkdown ? adapter.renderMarkdown(text) : new Markdown(text, 1, 1, markdownTheme());
    },
  };
}
