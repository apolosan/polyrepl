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
import { sessionPortFor } from "../repl/session-port.js";
import { backendTurnTool, resetTurnPipelineForTests, type BackendTurnAdapter, type TurnResult } from "./turn-pipeline.js";
// RF-WASM-01 (Phase 4): the host runtime is no longer imported for the
// output cap and the markdown theme — the truncation lives in the WASM
// core (with this project's port as the specification) and the theme is
// resolved through the lazy pi-host accessor.
// PRE-3: one default and one clamp for the six backends.
import { clampTurnTimeoutMs } from "../repl/turn-timing.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnvelope, type EnvelopeInput } from "../repl/envelope.js";
import { mcpSectionForTurn } from "../mcp/runtime.js";
import { ShellBackend } from "../repl/backend-shell.js";
import { getPolyreplVersion } from "../version.js";
import { buildToolText } from "./format.js";
import { capModelText, describeError } from "./model-text-cap.js";
import { backendGuidelines } from "./conformance.js";
import { consumeUnsafeConfirm } from "../repl/unsafe-confirm.js";
import { runBuiltinGuard } from "../repl/builtin-guard.js";
import {
  buildShellContextReadSnippet,
  buildShellContextWriteSnippet,
  parseJsContextReadOutput,
} from "../repl/context.js";
import { runLearnerPipeline, resetLearnerPipelineForTests } from "../repl/learner-pipeline.js";
import { appendEvent, journalPathFor } from "../repl/journal.js";
// ShellSession lives in the Node bridge (ESM) so unit tests and the tool share
// one implementation. Types come from src/shell/bridge.d.mts.
import { ShellSession, classifyShellFailure } from "../shell/bridge.mjs";
import {
  getShellSession,
  resetShellSessionRegistry,
  shellHelpersDir,
  shellStatePath,
} from "../repl/shell-session-registry.js";
import { stopConsolidationsForTests } from "../repl/learning-telemetry.js";

/** Per-projectRoot live session (state persists across turns within a session). */
/** RF-SH-068 parity: previous turn's AGENT_STATE keys per projectRoot — reflection evidence. */
const lastStateKeys = new Map<string, string[]>();

/** Tests: kill any live bash subprocess and clear the singleton map. */
export function resetShellSessionsForTests(): void {
  stopConsolidationsForTests();
  resetShellSessionRegistry();
  lastStateKeys.clear();
  agentVersions.clear();
  resetTurnPipelineForTests();
  // The fire-and-track recommend worker writes into the project root; stop it
  // so a test teardown never races the background writer (ENOTEMPTY).
  resetLearnerPipelineForTests();
}

/** RF-SEAM-06: shell session ownership lives in the repl layer (job lane access). */
export { shellStatePath, shellHelpersDir };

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
  return getShellSession(projectRoot);
}

/** RF-CONF-02: live AGENT_VERSION per projectRoot (same semantics as ReplSession.agentVersion). */
const agentVersions = new Map<string, number>();
function currentAgentVersion(root: string): number { return agentVersions.get(root) ?? 1; }
function bumpAgentVersion(root: string): void { agentVersions.set(root, currentAgentVersion(root) + 1); }

/** What the shell backend carries from `runScript`/`toolTurn` to the later pipeline hooks. */
interface ShellMeta {
  /** The raw bridge verdict (a degraded failure is still `rawOk` — the version bump follows it). */
  rawOk: boolean;
  exitCode?: number;
  keys: string[];
  sharedState?: { path: string; keys: number; removed?: number } | { path: string; error: string };
  degraded: boolean;
  degradedReason?: string;
  discovery: { bin: string; version: string };
}

type ShellRaw = Awaited<ReturnType<ShellSession["execute"]>>;

/**
 * RF-SH-026: classify a raw bridge result into the pipeline's TurnResult. A degraded failure
 * (command not found / path / syntax) is a FAILED turn for the learner even when bash exited 0.
 */
type ShellPayload = { kind: "code" } | { kind: "tool"; tool: { outputText: string } };

function toTurnResult(
  raw: ShellRaw,
  payload: ShellPayload,
  discovery: { bin: string; version: string },
): TurnResult {
  const rawOutput = raw.ok
    ? (raw.output ?? "")
    : payload.kind === "tool"
      ? // A failed TOOL turn renders its text exactly ONCE — no duplicate join,
        // no "shell turn failed" noise, no [DUMP][ERROR] echo.
        payload.tool.outputText
      : [raw.output ?? "", raw.stderr ?? "", raw.error ?? "", "shell turn failed"]
          .filter((line) => line.length > 0)
          .join("\n");
  const failure = classifyShellFailure(rawOutput, raw.exitCode);
  const turnOk = raw.ok && !failure.degraded;
  const turnError = failure.degraded ? (failure.reason ?? "DEGRADED: shell turn failed") : raw.error;
  const meta: ShellMeta = {
    rawOk: raw.ok,
    exitCode: raw.exitCode,
    keys: raw.keys ?? [],
    ...(raw.sharedState ? { sharedState: raw.sharedState } : {}),
    degraded: failure.degraded === true,
    ...(failure.degraded ? { degradedReason: turnError } : {}),
    discovery,
  };
  return {
    ok: turnOk,
    value: rawOutput,
    // RF-ANY-18: for a tool payload the failure text IS rawOutput; passing it as `error` too would
    // render it a second time behind the [DUMP][ERROR] header (buildToolText).
    ...(turnOk ? {} : { error: payload.kind === "tool" ? "" : (turnError ?? "unknown") }),
    meta: meta as unknown as Record<string, unknown>,
  };
}

const metaOf = (result: TurnResult | undefined): ShellMeta | undefined => result?.meta as ShellMeta | undefined;

async function discover(projectRoot: string): Promise<{ bin: string; version: string }> {
  const fallback = { bin: "bash", version: "0" };
  return new ShellBackend().discover({ projectRoot }).catch(() => fallback);
}

/** RF-12 / PRE-3 facts the immutable source contract pins live in this file (RF-SEAM-09). */
const SHELL_TURN: BackendTurnAdapter = {
  language: "shell",
  toolName: "shellrepl",
  toolLabel: "Shell REPL",
  description:
    "Execute POSIX shell snippets inside the polyrepl SHELL backend (RF-SH-001..047). " +
    "Persistent bash process: plain vars/functions/aliases/cwd survive across turns, AGENT_STATE is snapshotted to .agent/snapshots/agent_state.sh and restored on respawn. " +
    "RF-XLANG-02: the session also reads/writes the canonical cross-REPL map .agent/snapshots/agent_state.json, so a key registered here is visible to the other REPLs (and vice versa). " +
    "Parent env is sanitized (no TOKEN/KEY/PASSWORD leak); every turn is wrapped in a monotonic sentinel nonce. " +
    "Destructive commands (rm -rf, dd to raw devices, mkfs, find -delete, shutil.rmtree, awk system()) require unsafe_confirm=true for the turn. " +
    "Prefer the consolidated `polyrepl` tool with the persisted shell hint; this entry exists for direct LLM invocation.",
  promptSnippet: "Execute POSIX shell code in a persistent bash REPL (direct invocation; prefer polyrepl).",
  codeDescription: "POSIX shell snippet to execute on the SHELL backend.",
  // RF-CONF-05: the SAME guideline set as every other backend (only the SPECS row differs).
  promptGuidelines: backendGuidelines("shell"),
  versionHint: "?",
  providerName: "Shell",
  installHint: "",
  renderCallLabel: "shell script",
  env: () => ({ lang: "shell", bash: "?", node: process.version.replace(/^v/, ""), rep: "bash", polyrepl: getPolyreplVersion() }),
  envFor: (_session, result) => {
    const discovery = metaOf(result)?.discovery ?? { bin: "bash", version: "?" };
    return {
      lang: "shell",
      bash: discovery.version || "?",
      node: process.version.replace(/^v/, ""),
      rep: discovery.bin || "bash",
      polyrepl: getPolyreplVersion(),
    };
  },
  // RF-SEAM-06: the job lane and the turn share ONE port factory.
  openSession: (projectRoot) => sessionPortFor("shell", projectRoot),
  contextReadSnippet: () => buildShellContextReadSnippet(),
  contextWriteSnippet: (state) => buildShellContextWriteSnippet(state as never),
  helpersCatalog: readHelpersCatalog,
  extraParams: {
    unsafe_confirm: Type.Optional(
      Type.Boolean({
        description:
          "Set true ONLY after the user explicitly approved a destructive command for THIS turn " +
          "(rm -rf, dd to a raw device, mkfs, find -delete, shutil.rmtree, awk system(), fork bomb). " +
          "Without it the safety gate blocks the snippet and returns the reason.",
      }),
    ),
  },
  // RF-12: per-turn tool-activation guard (root-aware; idempotent).
  prepare: async (projectRoot: string) => {
    runBuiltinGuard(projectRoot);
  },
  // PRE-3: one default and one clamp for the six backends (default 120000 ms).
  resolveTimeout: (_raw: number | undefined, params: { timeout_ms?: number }) => clampTurnTimeoutMs(params.timeout_ms ?? 120_000),
  timeoutHint:
    "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
    "On timeout the whole process group is SIGTERM/SIGKILLed and the next turn respawns with the last snapshot restored.",
  abortGuard: (signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error("[CANCELLED] shell turn aborted before start");
  },
  // RF-SH-020: per-turn explicit approval. The direct tool parameter OR the one-shot
  // `/polyrepl unsafe` command (consumed here) unlocks a destructive snippet for THIS turn only.
  runScript: async (_session, c) => {
    const session = await getSession(c.projectRoot);
    const discovery = await discover(c.projectRoot);
    const armed = consumeUnsafeConfirm(c.projectRoot);
    const allowUnsafe = c.params.unsafe_confirm === true || armed;
    const raw = await session.execute(c.code, {
      timeoutMs: c.timeoutMs,
      ...(c.signal ? { signal: c.signal } : {}),
      ...(allowUnsafe ? { allowUnsafe: true } : {}),
    });
    return toTurnResult(raw, { kind: "code" }, discovery);
  },
  toolTurn: async (payload, c) => {
    // The legacy turn resolved the session, discovery and the one-shot unsafe flag BEFORE the payload split.
    await getSession(c?.projectRoot ?? process.cwd());
    const discovery = await discover(c?.projectRoot ?? process.cwd());
    consumeUnsafeConfirm(c?.projectRoot ?? process.cwd());
    const isError = payload.tool.isError;
    return toTurnResult(
      {
        ok: !isError,
        output: payload.tool.outputText,
        stderr: "",
        exitCode: isError ? 1 : 0,
        keys: [],
        ...(isError ? { error: payload.tool.outputText } : {}),
      } as ShellRaw,
      { kind: "tool", tool: payload.tool },
      discovery,
    );
  },
  // The dump runs BEFORE the learner step for the shell: keys come from the live bash session (not a
  // re-parse of the snapshot, so a secret never leaks into the envelope) and the journal markers below
  // keep the legacy order (shared-state merge, then the degraded classification).
  snapshotBeforeLearner: true,
  snapshotTurn: async (_session, c) => {
    const meta = metaOf(c.result)!;
    const projectRoot = c.projectRoot;
    // RF-XLANG-04: observable degradation — a failed canonical merge never breaks the turn.
    if (meta.sharedState && "error" in meta.sharedState) {
      try {
        appendEvent(journalPathFor(projectRoot), { event: "shell_shared_state_merge_failed", error: meta.sharedState.error });
      } catch { /* journal must never break a turn */ }
    }
    const stateKeys = meta.keys;
    const statePath = shellStatePath(projectRoot);
    const dumpMeta = fs.existsSync(statePath)
      ? { path: statePath, bytes: fs.statSync(statePath).size, keyCount: stateKeys.length }
      : undefined;
    if (meta.rawOk) bumpAgentVersion(projectRoot);
    const dump = dumpMeta && dumpMeta.bytes > 0
      ? {
          ok: true as const,
          path: dumpMeta.path,
          bytes: dumpMeta.bytes,
          keyCount: dumpMeta.keyCount,
          // RF-XLANG-04: report the canonical cross-REPL merge next to the native dump.
          ...(meta.sharedState ? { shared: meta.sharedState } : {}),
        }
      : { ok: false as const, reason: meta.rawOk ? "snapshot not present" : "turn failed before snapshot" };
    // RF-SH-026: degraded failures reach the journal with the same signal as other backends' exceptions.
    if (meta.degraded) {
      try {
        appendEvent(journalPathFor(projectRoot), { event: "shell_degraded", reason: meta.degradedReason, exitCode: meta.exitCode });
      } catch { /* journal must never break a turn */ }
    }
    return { stateKeys, dump, agentVersion: currentAgentVersion(projectRoot), remember: true };
  },
  // RF-SH observability: a shell-specific journal marker makes the backend visible in
  // `.agent/events.log` even when the learner pipeline is OFF.
  afterEnvelope: async (c) => {
    const meta = metaOf(c.result);
    try {
      appendEvent(journalPathFor(c.projectRoot), {
        event: "shell_turn",
        ok: meta?.rawOk,
        exitCode: meta?.exitCode,
        durationMs: c.durationMs,
        stateKeys: c.stateKeys.length,
      });
    } catch { /* journal must never break a turn */ }
  },
  toolText: (c) =>
    buildToolText(
      c.result.ok
        ? { ok: true as const, output: c.baseOutput, returns: [] }
        : // RF-ANY-18: a failed TOOL turn must not re-append its own text behind a
          // [DUMP][ERROR] trailer after [END] — the envelope already carries it once.
          {
            ok: false as const,
            output: c.baseOutput,
            error: c.payloadKind === "tool" ? "" : (c.result.error ?? "shell turn failed"),
          },
      c.truncation,
      c.fullPath,
    ),
  buildDetails: (c) => {
    const meta = metaOf(c.result);
    return {
      backend: "shell",
      version: meta?.discovery.version || "?",
      ok: c.ok,
      exitCode: meta?.exitCode,
      stateKeys: c.stateKeys,
      durationMs: c.durationMs,
      envelope: c.envelope,
      ...(meta?.sharedState ? { sharedState: meta.sharedState } : {}),
      ...(meta?.degraded ? { degraded: true } : {}),
      ...(c.truncated ? { truncated: true } : {}),
      ...(c.fullPath ? { fullPath: c.fullPath } : {}),
    };
  },
  journalSessionError: (projectRoot: string, error: unknown) => {
    try {
      appendEvent(journalPathFor(projectRoot), {
        event: "session_error",
        backend: "shell",
        error: error instanceof Error ? error.message : String(error),
      });
    } catch { /* journal must never break a turn */ }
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
  infraFailure: (projectRoot: string, turnInput: string, e: unknown) => {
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
      helpers: undefined,
      learning: undefined,
      situation: undefined,
      recommendedActions: undefined,
      context: undefined,
      reflection: undefined,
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
      },
    };
  },
  runLearner: (args: Parameters<typeof runLearnerPipeline>[0]) => runLearnerPipeline(args),
};

export const shellreplTool = { ...backendTurnTool(SHELL_TURN), language: "shell" as const };
