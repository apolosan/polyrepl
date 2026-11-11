// src/tools/shellrepl.ts — SHREPL tool entry (RF-SH-023/025 + RF-SH-026/027).
//
// Real execution surface: a persistent `bash` process (ShellSession in
// src/shell/bridge.mjs) that keeps plain variables, functions, aliases and cwd
// across turns, while `AGENT_STATE` + `shopt`/`set -o` options +
// functions/aliases/cwd are snapshotted to `.agent/snapshots/agent_state.sh`
// and restored on respawn (RF-SH-010, audit P-08).
//
// RF-XLANG-02: the SAME session also participates in the canonical cross-REPL
// JSON map `.agent/snapshots/agent_state.json` — shared keys are injected
// (existence-guarded) before each turn and the post-turn AGENT_STATE is merged
// back under the sibling `.lock`, so a key written here is readable/modifiable
// from Lua/Python/JS/Julia/SBCL and vice versa.
//
// Parity: the tool runs the same learner pipeline as Lua/Python/JS/Julia/
// SBCL (`runLearnerPipeline` + `recordLearnerTurn`), so `/polyrepl learning on`
// and the learner pipeline produces [CONTEXT]/[SITUATION]/
// [RECOMMENDED_ACTIONS]/[LEARNING]/[REFLECTION]/telemetry/pair/consolidation
// for shell turns too.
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
import { fileURLToPath } from "node:url";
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
import { currentMcpTurn } from "../mcp/turn-budget.js";
import { consumeHelpersSection } from "../repl/helpers-gate.js";
import { ShellBackend } from "../repl/backend-shell.js";
import { getPolyreplVersion } from "../version.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { backendGuidelines } from "./conformance.js";
import { consumeUnsafeConfirm } from "../repl/unsafe-confirm.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import {
  buildShellContextReadSnippet,
  buildShellContextWriteSnippet,
  parseJsContextReadOutput,
} from "../repl/context.js";
import {
  runLearnerPipeline,
  recordLearnerTurn,
  resetLearnerPipelineForTests,
  type PreScriptNarrative,
} from "../repl/learner-pipeline.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
// ShellSession lives in the Node bridge (ESM) so unit tests and the tool share
// one implementation. Types come from src/shell/bridge.d.mts.
import { ShellSession, classifyShellFailure } from "../shell/bridge.mjs";
import { stopConsolidationsForTests } from "../repl/learning-telemetry.js";

/** Per-projectRoot live session (state persists across turns within a session). */
const sessions = new Map<string, ShellSession>();
/** RF-SH-068 parity: previous turn's AGENT_STATE keys per projectRoot — reflection evidence. */
const lastStateKeys = new Map<string, string[]>();

/** Tests: kill any live bash subprocess and clear the singleton map. */
export function resetShellSessionsForTests(): void {
  stopConsolidationsForTests();
  for (const s of sessions.values()) s.kill("SIGKILL");
  sessions.clear();
  lastStateKeys.clear();
  // The fire-and-track recommend worker writes into the project root; stop it
  // so a test teardown never races the background writer (ENOTEMPTY).
  resetLearnerPipelineForTests();
}

/** Directory holding the bundled shell helpers (`*.sh`). */
function shellHelpersDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // dist/tools/shellrepl.js -> dist/shell/helpers; src/tools/shellrepl.ts -> src/shell/helpers
  return path.resolve(here, "..", "shell", "helpers");
}

/** RF-SH-010: per-project AGENT_STATE snapshot path (session convention). */
export function shellStatePath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "snapshots", "agent_state.sh");
}

let cachedHelpersCatalog: string | null = null;
/** RF-67 parity: compact helper catalog rendered once per session via the gate. */
function readHelpersCatalog(): string {
  if (cachedHelpersCatalog !== null) return cachedHelpersCatalog;
  try {
    const dir = shellHelpersDir();
    const lines: string[] = [];
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sh")).sort()) {
        const text = fs.readFileSync(path.join(dir, file), "utf8");
        for (const m of text.matchAll(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\)\s*\{/gm)) {
          lines.push(m[1]! + "()");
        }
      }
    }
    // The shell bundle exposes ~58 helpers; a 40-line cap silently hid the
    // state/sys/time packs from the one-shot [HELPERS] gate.
    const base = lines.length > 0 ? lines.slice(0, 120).join("\n") : "(no shell helpers registered)";
    // RF-SH-006: teach the one-shot discovery hint for the runtime surface.
    cachedHelpersCatalog =
      base +
      "\n# runtime discovery: helpers.catalog | helpers.list [pack] | helpers.search <kw> | helpers.help <name>";
  } catch {
    cachedHelpersCatalog = "(shell helpers catalog unavailable)";
  }
  return cachedHelpersCatalog;
}

async function getSession(projectRoot: string): Promise<ShellSession> {
  let session = sessions.get(projectRoot);
  if (session) return session;
  const backend = new ShellBackend();
  const discovery = await backend.discover({ projectRoot }).catch(() => ({
    bin: "bash",
    version: "0",
    args: ["-i"] as string[],
  }));
  const statePath = shellStatePath(projectRoot);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  session = new ShellSession({
    bin: discovery.bin,
    cwd: projectRoot,
    statePath,
    helpersDirs: [shellHelpersDir()],
    defaultTimeoutMs: 10_000,
    // RF-NMCP-020: the shell runs `mcp_call` in a separate process, so the
    // single-call budget is carried by env vars injected per turn.
    mcpTurnProvider: () => currentMcpTurn(),
  });
  sessions.set(projectRoot, session);
  return session;
}

interface ShellTurnDetails {
  backend: "shell";
  version: string;
  ok: boolean;
  envelope: string;
  exitCode?: number;
  stateKeys?: string[];
  durationMs?: number;
  truncated?: boolean;
  fullPath?: string;
  degraded?: boolean;
  /** RF-XLANG-04: canonical cross-REPL merge report for this turn. */
  sharedState?: { path: string; keys: number; removed?: number } | { path: string; error: string };
}


/** RF-CONF-02: live AGENT_VERSION per projectRoot (same semantics as ReplSession.agentVersion). */
const agentVersions = new Map<string, number>();
function currentAgentVersion(root: string): number { return agentVersions.get(root) ?? 1; }
function bumpAgentVersion(root: string): void { agentVersions.set(root, currentAgentVersion(root) + 1); }

export const shellreplTool = {
  name: "shellrepl",
  label: "Shell REPL",
  description:
    "Execute POSIX shell snippets inside the polyrepl SHELL backend (RF-SH-001..047). " +
    "Persistent bash process: plain vars/functions/aliases/cwd survive across turns, AGENT_STATE is snapshotted to .agent/snapshots/agent_state.sh and restored on respawn. " +
    "RF-XLANG-02: the session also reads/writes the canonical cross-REPL map .agent/snapshots/agent_state.json, so a key registered here is visible to the other REPLs (and vice versa). " +
    "Parent env is sanitized (no TOKEN/KEY/PASSWORD leak); every turn is wrapped in a monotonic sentinel nonce. " +
    "Destructive commands (rm -rf, dd to raw devices, mkfs, find -delete, shutil.rmtree, awk system()) require unsafe_confirm=true for the turn. " +
    "Prefer the consolidated `polyrepl` tool with the persisted shell hint; this entry exists for direct LLM invocation.",
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("shell"),
  language: "shell" as const,
  parameters: Type.Object({
    code: Type.String({ description: "POSIX shell snippet to execute on the SHELL backend." }),
    timeout_ms: Type.Optional(
      Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description:
          "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
          "On timeout the whole process group is SIGTERM/SIGKILLed and the next turn respawns with the last snapshot restored.",
      }),
    ),
    unsafe_confirm: Type.Optional(
      Type.Boolean({
        description:
          "Set true ONLY after the user explicitly approved a destructive command for THIS turn " +
          "(rm -rf, dd to a raw device, mkfs, find -delete, shutil.rmtree, awk system(), fork bomb). " +
          "Without it the safety gate blocks the snippet and returns the reason.",
      }),
    ),
  }),
  async execute(
    _toolCallId: string,
    params: {
      code: string;
      timeout_ms?: number;
      unsafe_confirm?: boolean;
      preNarrative?: PreScriptNarrative;
    },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: {
      cwd?: string;
      sessionManager?: { getSessionId?: () => unknown };
      modelRegistry?: unknown;
      model?: unknown;
    },
  ): Promise<AgentToolResult<Record<string, unknown>>> {
    if (signal?.aborted) throw new Error("[CANCELLED] shell turn aborted before start");
    // D33/D36: turn-entry timestamp anchors the adaptive narrative budget + host-call budget.
    const turnEntryMs = Date.now();
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: per-turn tool-activation guard (root-aware; idempotent).
    runBuiltinGuard(projectRoot);
    const timeoutMs = clampTurnTimeoutMs(params.timeout_ms ?? 120_000);
    // RF-1103: the turn payload — a script (default) or an executed tool call (tool-call payload).
    const payload = readTurnPayload(params);
    const turnInput = payload.kind === "tool" ? payload.tool.inputText : params.code;

    // The learner turn is recorded after this turn's telemetry is written: the record
    // call is idempotent and never breaks the turn.
    const t0 = Date.now();
    let result: Awaited<ReturnType<ShellSession["execute"]>>;
    let discovery = { bin: "bash", version: "0" };
    try {
      const session = await getSession(projectRoot);
      const backend = new ShellBackend();
      discovery = await backend.discover({ projectRoot }).catch(() => discovery);
      // RF-SH-020: per-turn explicit approval. The direct tool parameter OR the
      // one-shot `/polyrepl unsafe` command (consumed here) unlocks a
      // destructive snippet for THIS turn only.
      const armed = consumeUnsafeConfirm(projectRoot);
      const allowUnsafe = params.unsafe_confirm === true || armed;
      result = payload.kind === "tool"
        ? {
            ok: !payload.tool.isError,
            output: payload.tool.outputText,
            stderr: "",
            exitCode: payload.tool.isError ? 1 : 0,
            keys: [],
            ...(payload.tool.isError ? { error: payload.tool.outputText } : {}),
          }
        : await session.execute(payload.code, {
            timeoutMs,
            ...(signal ? { signal } : {}),
            ...(allowUnsafe ? { allowUnsafe: true } : {}),
          });
    } catch (e) {
      // RF-CONF-07: an infrastructure failure MUST reach the journal (AGENTS.md §12 diagnosis path).
      try {
        appendEvent(journalPathFor(projectRoot), {
          event: "session_error",
          backend: "shell",
          error: e instanceof Error ? e.message : String(e),
        });
      } catch { /* journal must never break a turn */ }
      const envelope = buildEnvelope({
        mcp: mcpSectionForTurn(projectRoot),
        env: { lang: "shell", bash: "?", node: process.version.replace(/^v/, ""), rep: "bash", polyrepl: getPolyreplVersion() },
        stateKeys: [],
        agentVersion: currentAgentVersion(projectRoot),
        input: turnInput,
        // F-REPLCORE-07: an OS/interpreter message is clamped to the RF-ANY-11 bound.
        output: `Shell session error: ${describeError(e)}`,
        dump: { ok: false as const, reason: "session error" },
      }, { projectRoot });
      // F-REPLCORE-06: the infra-failure envelope is model-facing text and goes
      // through the same 50KB/2000-line gate as every other turn.
      const capped = capModelText(envelope, projectRoot);
      return {
        content: [{ type: "text" as const, text: capped.text }],
        details: {
          backend: "shell",
          version: "?",
          ok: false,
          ...(capped.truncated ? { truncated: true } : {}),
          ...(capped.fullPath ? { fullPath: capped.fullPath } : {}),
          envelope,
        } satisfies ShellTurnDetails,
      };
    }
    const durationMs = Date.now() - t0;

    // RF-XLANG-04: observable degradation — a failed canonical merge never
    // breaks the turn, but it MUST reach the journal (AGENTS.md §10).
    if (result.sharedState && "error" in result.sharedState) {
      try {
        appendEvent(journalPathFor(projectRoot), {
          event: "shell_shared_state_merge_failed",
          error: result.sharedState.error,
        });
      } catch { /* journal must never break a turn */ }
    }

    // RF-SH-022/029: state keys come from the live bash session (not from a
    // re-parse of the snapshot) so a secret never leaks into the envelope.
    const stateKeys = result.keys ?? [];
    const prevStateKeys = lastStateKeys.get(projectRoot);
    const statePath = shellStatePath(projectRoot);
    const dumpMeta = fs.existsSync(statePath)
      ? { path: statePath, bytes: fs.statSync(statePath).size, keyCount: stateKeys.length }
      : undefined;
    const rawOutput = result.ok
      ? (result.output ?? "")
      : payload.kind === "tool"
        ? // A failed TOOL turn renders its text exactly ONCE — no duplicate join,
          // no "shell turn failed" noise, no [DUMP][ERROR] echo.
          payload.tool.outputText
        : [
            result.output ?? "",
            result.stderr ?? "",
            result.error ?? "",
            "shell turn failed",
          ]
            .filter((line) => line.length > 0)
            .join("\n");
    if (result.ok) bumpAgentVersion(projectRoot);
    const dumpSection = dumpMeta && dumpMeta.bytes > 0
      ? {
          ok: true as const,
          path: dumpMeta.path,
          bytes: dumpMeta.bytes,
          keyCount: dumpMeta.keyCount,
          // RF-XLANG-04: report the canonical cross-REPL merge next to the native dump.
          ...(result.sharedState ? { shared: result.sharedState } : {}),
        }
      : { ok: false as const, reason: result.ok ? "snapshot not present" : "turn failed before snapshot" };

    // RF-SH-026: classify shell failures (command not found / path / syntax)
    // as DEGRADED so the learner + JEV surfaces receive the same signal as the
    // other backends' exceptions. Nonzero exits with a benign message stay OK.
    const failure = classifyShellFailure(rawOutput, result.exitCode);
    const turnOk = result.ok && !failure.degraded;
    const turnError = failure.degraded ? (failure.reason ?? "DEGRADED: shell turn failed") : result.error;
    if (failure.degraded) {
      try {
        appendEvent(journalPathFor(projectRoot), {
          event: "shell_degraded",
          reason: turnError,
          exitCode: result.exitCode,
        });
      } catch { /* journal must never break a turn */ }
    }

    // RF-SH-026 parity: the shared learner pipeline sees the same evidence
    // as every other backend. [CONTEXT] read/write ride on AGENT_STATE.context
    // (JSON string in the shell session); degradation is always graceful.
    const pipeline = await runLearnerPipeline({
      projectRoot,
      turnEntryMs,
      language: "shell",
      ...(params.preNarrative !== undefined ? { preNarrative: params.preNarrative } : {}),
      code: turnInput,
      actionKind: payload.kind === "tool" ? "tool" : undefined,
      ok: turnOk,
      // RF-ANY-18: for a tool payload the failure text IS rawOutput; passing it
      // as `error` too would render it a second time behind the [DUMP][ERROR]
      // header (buildToolText), so the error channel stays empty here.
      ...(turnOk ? {} : { error: payload.kind === "tool" ? "" : (turnError ?? "unknown") }),
      durationMs,
      rawOutput,
      stateKeys,
      ...(prevStateKeys ? { prevStateKeys } : {}),
      dumpOk: dumpSection.ok,
      ctx: ctx ?? {},
      ...(signal ? { signal } : {}),
      readContext: async () => {
        const session = await getSession(projectRoot);
        // RF-XLANG-02: plumbing turn — no shared-map injection/merge churn.
        const read = await session.execute(buildShellContextReadSnippet(), { timeoutMs: 5000, sharedState: false });
        return read.ok ? parseJsContextReadOutput(read.output) : null;
      },
      writeContext: async (state) => {
        const session = await getSession(projectRoot);
        // RF-XLANG-02: plumbing turn — the next user turn publishes the new
        // context to the canonical map in its own merge.
        await session.execute(buildShellContextWriteSnippet(state), { timeoutMs: 5000, sharedState: false });
      },
    });
    lastStateKeys.set(projectRoot, stateKeys);

    const envelope = buildEnvelope({
      mcp: mcpSectionForTurn(projectRoot),
      env: {
        lang: "shell",
        bash: discovery.version || "?",
        node: process.version.replace(/^v/, ""),
        rep: discovery.bin || "bash",
        polyrepl: getPolyreplVersion(),
      },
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
      language: "shell",
      code: turnInput,
      ok: turnOk,
      ...(turnOk ? {} : { error: turnError ?? "unknown" }),
      durationMs,
      rawOutput,
      envelope,
      reflection: pipeline.reflection,
      ...(pipeline.contextGeneral ? { contextGeneral: pipeline.contextGeneral } : {}),
      ...(pipeline.situationFresh ? { situationSection: pipeline.situationFresh } : {}),
      learningActive: pipeline.learningActive,
      signal,
      learnerPython: pipeline.learnerPython,
      dumpOk: dumpSection.ok,
      ctx: ctx ?? {},
    });
    // RF-SH observability: a shell-specific journal marker makes the backend
    // visible in `.agent/events.log` even when the learner pipeline is OFF.
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "shell_turn",
        ok: result.ok,
        exitCode: result.exitCode,
        durationMs,
        stateKeys: stateKeys.length,
      });
    } catch { /* journal must never break a turn */ }

    // RF-04 parity: truncate model-facing text at 50KB / 2000 lines; the full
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
    const text = buildToolText(
      turnOk
        ? { ok: true as const, output: baseOutput, returns: [] }
        : // RF-ANY-18: a failed TOOL turn must not re-append its own text behind a
          // [DUMP][ERROR] trailer after [END] — the envelope already carries it once.
          {
            ok: false as const,
            output: baseOutput,
            error: payload.kind === "tool" ? "" : (turnError ?? "shell turn failed"),
          },
      truncation,
      fullPath,
    );

    return {
      content: [{ type: "text" as const, text }],
      details: {
        backend: "shell",
        version: discovery.version || "?",
        ok: turnOk,
        exitCode: result.exitCode,
        stateKeys,
        durationMs,
        envelope,
        ...(result.sharedState ? { sharedState: result.sharedState } : {}),
        ...(failure.degraded ? { degraded: true } : {}),
        ...(truncation.truncated ? { truncated: true } : {}),
        ...(fullPath ? { fullPath } : {}),
      } satisfies ShellTurnDetails & Record<string, unknown>,
    };
  },

  renderCall(args: { code?: string; nonce?: string }, _theme: Theme): Component {
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`shell script (${bytes} bytes)\n`, 0, 0);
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
      expanded ? envelope : buildCollapsedPreview(envelope, "shell"),
      1,
      1,
      markdownTheme(),
    );
  },
};

// Reference extension root so parity tests can spot when the tool was loaded.