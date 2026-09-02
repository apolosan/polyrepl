// `pyrepl` tool definition — Python REPL execution surface (M3b: Jupyter kernel).
//
// Identical envelope contract as the `luarepl` tool ([ENV]..[END]) but bound to
// the Python/Jupyter backend; the `[INPUT]` fence language hint switches to
// `python` so the Markdown renderer applies Python syntax highlighting in the TUI.
//
// `renderResult` returns a `Markdown` component (from `@earendil-works/pi-tui`)
// whose theme is wired to `getMarkdownTheme()` (from `@earendil-works/pi-coding-agent`).
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  getMarkdownTheme,
  type Theme,
  truncateHead,
  type AgentToolResult,
  type ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { buildEnvelope, buildCollapsedPreview } from "../repl/envelope.js";
import { generateReflection, formatReflection } from "../repl/reflection.js";
import { recallLocale } from "../i18n/index.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  generateContext,
  parseContextReadOutput,
  type PreviousContext,
} from "../repl/context.js";
import {
  buildPythonContextRegisterSnippet,
  deriveContextFromScript,
} from "../repl/context-store.js";
import {
  generateSubtasks,
  type Subtask,
  type SubtaskState,
} from "../repl/subtasks.js";
import { dispatchSubtasks, type SubagentRunner, type SubagentResult } from "../rlm/orchestrator.js";
import { appendEvent } from "../repl/journal.js";
import { buildSessionRlm } from "../repl/rlm-wiring.js";
import { LuaReplSession } from "../repl/session.js";
import { PythonBackend } from "../repl/backend-python.js";
import { buildToolText, type TruncationShape } from "./format.js";
import { getPolyreplVersion } from "../version.js";

// RF-96: alias to the single package version (POLYREPL_VERSION in src/version.ts).
// Kept as PYREPL_VERSION for backward compatibility with the existing
// public API (re-exports, snapshots, etc.).
export const PYREPL_VERSION: string = getPolyreplVersion();
const sessions = new Map<string, LuaReplSession>();
/** RF-68: previous turn's AGENT_STATE keys per projectRoot — real state-diff evidence for the reflection prompt. */
const lastStateKeys = new Map<string, string[]>();
// RF-67: one-shot [HELPERS] gate — armed on extension load (first interaction
// of a session) and re-armed by index.ts on session_start / session_compact.
let helpersSectionVisible = true;
/** RF-67: re-arm the one-shot [HELPERS] section (session boundary events). */
export function setHelpersSectionVisible(visible: boolean): void {
  helpersSectionVisible = visible;
}
/** RF-67: consume the gate — true only for the first interaction after arming. */
export function consumeHelpersSection(): boolean {
  const visible = helpersSectionVisible;
  helpersSectionVisible = false;
  return visible;
}

/** Tests: clear singletons (kill any live subprocesses) between tmpdirs. */
export function resetSessionsForTests(): void {
  for (const s of sessions.values()) s.kill();
  sessions.clear();
  lastStateKeys.clear();
}

async function getSession(projectRoot: string): Promise<LuaReplSession> {
  let session = sessions.get(projectRoot);
  if (!session) {
    session = new LuaReplSession(projectRoot, new PythonBackend());
    await session.start();
    sessions.set(projectRoot, session);
  }
  return session;
}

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

export const pyreplTool = {
  name: "pyrepl",
  label: "Python REPL",
  description:
    "Exclusive Python REPL execution environment: persistent Jupyter kernel. " +
    "Context-as-variable: data lives in Python globals (AGENT_STATE is the root for state between turns); " +
    "only what the script prints (print / sys.stdout.write) or the final expression value enters the context window. " +
    "Prefer the bundled helper packs for file I/O and shell work — fs.read_file / fs.write_file / fs.ls, sh.run — they are token-cheap; raw open()/subprocess remain available when no helper fits (nothing is locked). " +
    "Limits: configurable timeout (100 ms min, 1800000 ms = 30 min max, 120000 ms default), output truncated at 50KB / 2000 lines. " +
    "Ships a pre-built helper library (pure-Python packs: fs, sh, json, web, mcp, text, state, time, path, framework) — run helpers.list() / helpers.help('<name>') to discover. " +
    "MCP tools are invoked directly from pi — pyrepl is not required for them.",
  promptSnippet: "Execute Python code in a persistent Jupyter kernel REPL (exclusive action environment)",
  promptGuidelines: [
    "Use pyrepl when Python tooling is preferred — numerical/scientific/data/ML work, JSON/YAML ergonomics, rich stdlib (pathlib, dataclasses, asyncio), or when the project ecosystem is Python.",
    "Use pyrepl state rules: keep data in the AGENT_STATE dict (persists across turns); print only what you need to see.",
    "Use pyrepl for inspection discipline: check type()/len()/sliced previews first, never print the whole object.",
    "Within pyrepl, PREFER helpers over raw stdlib: fs.read_file(path,{head})/fs.write_file/fs.ls, sh.run(cmd), json.encode/decode, web.fetch, mcp.call, state.get/set, text.peek — helpers return (value, err), never throw; raw open()/subprocess only when no helper matches. Discover BEFORE scripting: helpers.list(), helpers.help('<name>') (params+contract), helpers.search('<kw>').",
  ],
  parameters: Type.Object({
    code: Type.String({
      description: "Python script to execute in this turn. State between turns: dict AGENT_STATE in the kernel globals.",
    }),
    timeout_ms: Type.Optional(
      Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description:
          "Per-turn execution timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
          "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
          "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
      }),
    ),
  }),
  async execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: PyreplDetails }> {
    if (signal?.aborted) {
      throw new Error("[CANCELLED] pyrepl turn aborted before start");
    }
    const projectRoot = ctx?.cwd ?? process.cwd();
    const timeoutMs = params.timeout_ms ?? 120_000;
    const t0 = Date.now();
    const session = await getSession(projectRoot);
    try {
    // RF-66/RF-67: catalog text comes from the Python helper registry itself
    let helpersCatalog: string | undefined;
    const prevStateKeys: string[] = lastStateKeys.get(projectRoot) ?? [];
    if (consumeHelpersSection()) {
      try {
        helpersCatalog = await session.getHelpersCatalog();
      } catch {
        helpersCatalog = undefined;
      }
    }
    const result = await session.execute(params.code, { timeoutMs, signal });
    const durationMs = Date.now() - t0;
    const journalPath = `${projectRoot}/.agent/events.log`;
    // RF-94: wire the sub-LLM (RLM) when the host provides modelRegistry + model.
    // Mirrors the luarepl wiring. Returns null when the gate is closed (graceful
    // degradation: generateContext/generateReflection fall back to NOTICE_NO_LLM).
    const rlm = buildSessionRlm(ctx ?? {}, projectRoot);
    const llmQueryForTurn = rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined;
    // RF-72..RF-76: [CONTEXT] pipeline
    let prevCtx: PreviousContext | null = null;
    try {
      const read = await session.execute(buildContextReadSnippet(), { timeoutMs: 5000 });
      if (read.ok) prevCtx = parseContextReadOutput(read.output);
    } catch {
      prevCtx = null;
    }
    const contextResult = await generateContext(
      {
        input: params.code,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        durationMs,
      },
      prevCtx,
      llmQueryForTurn,
      undefined,
      "python", // RF-94: language hint — makes the prompt language-aware
      recallLocale(), // RF-IO-15: UI locale
    );
    if (contextResult.state) {
      try {
        await session.execute(buildContextWriteSnippet(contextResult.state), { timeoutMs: 5000 });
      } catch (err) {
        appendEvent(journalPath, {
          event: "context_write_failed",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    appendEvent(journalPath, {
      event: "context",
      merged: contextResult.merged,
      llmUsed: contextResult.llmUsed,
      ...(contextResult.notice ? { notice: contextResult.notice } : {})
    });
    const contextSection = contextResult.state?.general ?? prevCtx?.general ?? contextResult.notice;
    // RF-207/208/209: register the execution context in AGENT_STATE under a
    // mnemonic key derived from the action's intent. Match-based update:
    // a similar existing entry is updated in place (no duplicate). Errors
    // here NEVER break the turn.
    try {
      const derived = deriveContextFromScript(params.code, {
        language: "python",
        durationMs,
      });
      const regSnippet = buildPythonContextRegisterSnippet(
        {
          kind: derived.kind,
          intent: derived.intent,
          body: params.code,
          ...(derived.meta ? { meta: derived.meta } : {}),
        },
        { capturedAt: new Date().toISOString() },
      );
      await session.execute(regSnippet, { timeoutMs: 5000 });
    } catch (err) {
      appendEvent(journalPath, {
        event: "context_register_failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // RF-160..RF-166: SUBTASKS decomposition pipeline + multi-agent dispatch.
    // Mirrors the luarepl wiring. Anchored to the rolling session [CONTEXT]
    // (context_general) so branches EXTEND the context thread and individuals
    // are ORTHOGONAL to it. The SubagentRunner produces a synthetic summary
    // (MVP degradation); future iterations may replace it with per-task
    // execution that shares AGENT_STATE via the canonical JSON snapshot.
    let subtasksState: SubtaskState | null = null;
    let subtasksContextAnchored = false;
    let subtasksNotice: string | undefined;
    let dispatchSummaries: string[] = [];
    let queuedTasks: Subtask[] = [];
    try {
      const subtasksResult = await generateSubtasks(
        { input: params.code, language: "python", previousContext: prevCtx?.general },
        llmQueryForTurn,
      );
      subtasksState = subtasksResult.state;
      subtasksContextAnchored = subtasksResult.contextAnchored ?? false;
      subtasksNotice = subtasksResult.notice;
      const syntheticRunner: SubagentRunner = {
        async runSubagent(sub, _sharedStatePath): Promise<SubagentResult> {
          return {
            summary: `[${sub.kind}/${sub.mode}] ${sub.title}`,
            completedAt: new Date().toISOString(),
          };
        },
      };
      const sharedStatePath = `${projectRoot}/.agent/snapshots/agent_state.json`;
      const dispatch = await dispatchSubtasks(
        subtasksState.subtasks,
        sharedStatePath,
        syntheticRunner,
        { signal },
      );
      dispatchSummaries = dispatch.subagentResults.map(
        (r) => r.result.summary ?? r.result.error ?? "(no summary)",
      );
      queuedTasks = dispatch.queued;
    } catch (err) {
      subtasksNotice = `(subtasks unavailable — ${err instanceof Error ? err.message : String(err)})`;
    }
    // Memento: dump at end of turn (Restriction 11 / §10)
    let dump: Record<string, unknown>;
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
      session.agentVersion++;
      dump = { ok: true as const, ...snap };
    } catch (err) {
      dump = { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }
    appendEvent(journalPath, {
      event: "turn",
      status: result.ok ? "ok" : result.error.includes("timed out") ? "timeout" : "err",
      durationMs,
      scriptBytes: Buffer.byteLength(params.code),
      outputBytes: Buffer.byteLength(result.output)
    });
    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    if (dump.ok) lastStateKeys.set(projectRoot, stateKeys);
    // Build the Python-shaped [ENV] line
    const env = session.pyBoot
      ? {
          lang: "python" as const,
          py: session.pyBoot.py,
          ipykernel: session.pyBoot.ipykernel,
          jc: session.pyBoot.jc,
          zmq: session.pyBoot.zmq,
          rep: `${session.interpreterBin || "python"} ${session.pyBoot.cmd || ""}`.trim(),
          polyrepl: PYREPL_VERSION,
        }
      : {
          lang: "python" as const,
          py: "?",
          ipykernel: "?",
          jc: "?",
          zmq: "?",
          rep: "python",
          polyrepl: PYREPL_VERSION,
        };
    const envelope = buildEnvelope({
      env,
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: buildToolText(result, null),
      helpers: helpersCatalog,
      context: contextSection,
      subtasks: subtasksState
        ? {
            tasks: subtasksState.subtasks,
            contextAnchored: subtasksContextAnchored,
            summaries: dispatchSummaries,
            queued: queuedTasks,
            ...(subtasksNotice ? { notice: subtasksNotice } : {}),
          }
        : undefined,
      reflection: formatReflection(await generateReflection({
        input: params.code,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        stateKeys,
        prevStateKeys,
        durationMs,
        scriptBytes: Buffer.byteLength(params.code),
        outputBytes: Buffer.byteLength(result.output),
        truncated: false,
        dumpOk: !!(dump as { ok?: boolean }).ok,
      }, llmQueryForTurn, "python", recallLocale())), // RF-94: language + llmQuery wiring; RF-IO-15: ui locale

    });
    if (!result.ok) {
      throw new Error(envelope);
    }
    const truncation = truncateHead(envelope, {
      maxLines: DEFAULT_MAX_LINES,
      maxBytes: DEFAULT_MAX_BYTES,
    }) as unknown as TruncationShape;
    let fullPath: string | undefined;
    if (truncation.truncated) {
      fullPath = `${projectRoot}/.agent/last-full-output.log`;
      const { writeFileSync } = await import("node:fs");
      writeFileSync(fullPath, envelope, "utf8");
    }
    const baseOutput = truncation.truncated ? String(truncation.content) : envelope;
    const text = buildToolText({ ok: true, output: baseOutput, returns: [] }, truncation, fullPath);
    return {
      content: [{ type: "text" as const, text }],
      details: {
        status: "ok",
        returns: result.returns,
        durationMs,
        stateKeys,
        truncated: truncation.truncated,
        ...(fullPath ? { fullPath } : {}),
        envelope,
      },
    };
    } finally {
      try { session.kill(); } catch {}
      sessions.delete(projectRoot);
    }
  },
  renderCall(args: { code?: string }, _theme: Theme): Component {
    // RF-98: standardized tool header — `<tool> script (<N> bytes)\n`. The byte
    // count is the UTF-8 size of the user code argument (NOT the output). The
    // trailing newline keeps the call preview visually separated from the body.
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`python script (${bytes} bytes)\n`, 0, 0);
  },
  /**
   * Custom TUI rendering — identical pattern to luarepl.ts but the [INPUT]
   * fence becomes Python syntax-highlighted.
   */
  renderResult(result: AgentToolResult<PyreplDetails>, options: ToolRenderResultOptions | undefined, _theme: Theme): Component {
    const envelope = (result.details as PyreplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "python"),
      1,
      1,
      getMarkdownTheme(),
    );
  },
};
