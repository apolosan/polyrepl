// `luarepl` tool definition — single Facade/Gateway action surface for the agent.
//
// `renderResult` returns a `Markdown` component (from `@earendil-works/pi-tui`)
// whose theme is wired to `getMarkdownTheme()` (from `@earendil-works/pi-coding-agent`).
// The theme's `highlightCode` delegates to `cli-highlight`, so the `[INPUT]`
// fence in our envelope (language: "lua") is rendered as Lua syntax-highlighted
// code in the TUI. The rest of the envelope sections render as monospace text.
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
import { buildEnvelope , buildCollapsedPreview } from "../repl/envelope.js";
import { generateReflection, formatReflection } from "../repl/reflection.js";
import {
  buildContextReadSnippet,
  buildContextWriteSnippet,
  generateContext,
  parseContextReadOutput,
  type PreviousContext,
} from "../repl/context.js";
import { appendEvent } from "../repl/journal.js";
import { LuaReplSession } from "../repl/session.js";
import { createHostRegistryBackend } from "../rlm/backend.js";
import { createRlm, type Rlm } from "../rlm/llm-query.js";
import { buildToolText, type TruncationShape } from "./format.js";
export const LUAREPL_VERSION = "0.4.0";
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
/** RF-12: guard injected by the factory — applies `deactivate` on every turn (usage invariant). */
let builtinGuard: (() => void) | null = null;
export function setBuiltinGuard(fn: () => void): void {
  builtinGuard = fn;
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
    session = new LuaReplSession(projectRoot);
    await session.start();
    sessions.set(projectRoot, session);
  }
  return session;
}
interface LuareplDetails {
  status?: "ok" | "error";
  returns?: string[];
  durationMs?: number;
  stateKeys?: string[];
  truncated?: boolean;
  fullPath?: string;
  /** Full envelope kept verbatim for the renderer — never truncated here. */
  envelope?: string;
}
export const luareplTool = {
  name: "luarepl",
  label: "Lua REPL",
  description:
    "Exclusive action execution environment: persistent Lua REPL (RLM). " +
    "Context-as-variable: data lives in Lua variables (AGENT_STATE is the root for state between turns); " +
    "only what the script prints (print/io.write) or returns enters the context window. " +
    "Prefer the bundled helper packs for file I/O and shell work — fs.read_file/fs.write_file/fs.ls, sh.run — they are token-cheap; raw io.open/os.execute or any other Lua stdlib remain available when no helper fits (nothing is locked). " +
    "Limits: configurable timeout, output truncated at 50KB / 2000 lines. " +
    "Ships a pre-built helper library (pure-Lua packs: fs, sh, json, web, mcp, text, state, time, path, vcs, proc) — run helpers.list() / helpers.help('<name>') to discover. " +
    "MCP tools (vector-memory, design-patterns, codebase-state-manager, taskmanager, sequential-thinking, ripgrep) are invoked directly from pi — luarepl is not required for them.",
  promptSnippet: "Execute Lua code in a persistent REPL (exclusive action environment)",
  promptGuidelines: [
    "Use luarepl for EVERY action on the system (file read/write/edit/search/execution/build/tests/git) — it replaces granular tools.",
    "Use luarepl state rules: keep data in Lua variables (AGENT_STATE persists across turns); print only what you need to see.",
    "Use luarepl for inspection discipline: check metadata first (#t, type(t), sliced previews), never dump raw data.",
    "Within luarepl, PREFER helpers over raw stdlib: fs.read_file(path,{head})/fs.write_file/fs.ls, sh.run(cmd), json.encode/decode, web.fetch, mcp.call, state.get/set, text.peek — helpers return (value, err), never throw; raw io.open/os.execute only when no helper matches. Discover BEFORE scripting: helpers.list(), helpers.help('<name>') (params+contract), helpers.search('<kw>').",
  ],
  parameters: Type.Object({
    code: Type.String({
      description: "Lua script to execute in this turn. State between turns: global table AGENT_STATE.",
    }),
    timeout_ms: Type.Optional(
      Type.Integer({ minimum: 100, maximum: 120_000, description: "Execution timeout in ms (default 60000)" }),
    ),
  }),
  async execute(
    toolCallId: string,
    params: { code: string; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string; modelRegistry?: unknown; model?: unknown },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: LuareplDetails }> {
    // RF-09: pre-aborted signal -> fail fast, no spawn
    if (signal?.aborted) {
      throw new Error("[CANCELLED] luarepl turn aborted before start");
    }
    const projectRoot = ctx?.cwd ?? process.cwd();
    // RF-12: invariant — no agent turn runs with builtins active
    builtinGuard?.();
    const timeoutMs = params.timeout_ms ?? 60_000;
    const t0 = Date.now();
    const session = await getSession(projectRoot);
    // RF-66/RF-67: catalog text comes from the Lua helper registry itself
    let helpersCatalog: string | undefined;
    const prevStateKeys: string[] = lastStateKeys.get(projectRoot) ?? [];
    if (consumeHelpersSection()) {
      try {
        helpersCatalog = await session.getHelpersCatalog();
      } catch {
        helpersCatalog = undefined;
      }
    }
    // M1 / RF-13: route the turn through the host-call bridge when RLM is available
    let rlm: Rlm | null = null;
    if (process.env.LUAREPL_RLM !== "0" && ctx?.modelRegistry && ctx?.model) {
      const journalPath = `${projectRoot}/.agent/events.log`;
      rlm = createRlm({
        backend: createHostRegistryBackend(
          ctx.modelRegistry as Parameters<typeof createHostRegistryBackend>[0],
          ctx.model as Parameters<typeof createHostRegistryBackend>[1],
        ),
        budget: {},
        onEvent: (e) =>
          appendEvent(journalPath, { event: `sub_llm_${e.type.replace("sub_llm_", "")}`, ...e }),
      });
    }
    const result = rlm
      ? await session.execWithHostCalls(
          params.code,
          async (req) => {
            if (req.kind !== "llm_query" && req.kind !== "rlm_query") {
              throw new Error(`Unknown HOST_CALL: ${req.kind}`);
            }
            return rlm.llmQuery(req.prompt, { signal });
          },
          { timeoutMs, signal },
        )
      : await session.execute(params.code, { timeoutMs, signal });
    const durationMs = Date.now() - t0;
    // RF-72..RF-76: [CONTEXT] pipeline — read previous general from AGENT_STATE,
    // run the specific (+merge) sub-LLM analyses and write the new state back
    // BEFORE the snapshot dump so AGENT_STATE.context persists (Memento).
    // Degradation: previous general preserved; explicit notice when none exists.
    // The pipeline NEVER breaks the turn (Fallback).
    const journalPath = `${projectRoot}/.agent/events.log`;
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
      rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined,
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
      ...(contextResult.notice ? { notice: contextResult.notice } : {}),
    });
    const contextSection = contextResult.state?.general ?? prevCtx?.general ?? contextResult.notice;
    // Memento: dump ALWAYS at end of turn (Restriction 11 / §10)
    let dump: Record<string, unknown>;
    try {
      const snap = await session.persistSnapshot({ timeoutMs: Math.min(timeoutMs, 5000) });
      session.agentVersion++;
      dump = { ok: true as const, ...snap };
    } catch (err) {
      dump = { ok: false as const, reason: err instanceof Error ? err.message : String(err) };
    }
    appendEvent(`${projectRoot}/.agent/events.log`, {
      event: "turn",
      status: result.ok ? "ok" : result.error.includes("timed out") ? "timeout" : "err",
      durationMs,
      scriptBytes: Buffer.byteLength(params.code),
      outputBytes: Buffer.byteLength(result.output),
    });
    // RF-06: ALL keys surface in the envelope (Restriction 11 / §10);
    // the previous `.slice(0, 20)` hid audit data. No arbitrary cap.
    const stateKeys = dump.ok ? ((dump.keys as string[]) ?? []) : [];
    if (dump.ok) lastStateKeys.set(projectRoot, stateKeys);
    const envelope = buildEnvelope({
      env: session.backend.language === "python" && session.pyBoot
        ? { lang: "python", py: session.pyBoot.py, ipykernel: session.pyBoot.ipykernel, jc: session.pyBoot.jc, zmq: session.pyBoot.zmq, rep: `${session.interpreterBin || "python"} ${session.pyBoot.cmd || ""}`, luarepl: LUAREPL_VERSION }
        : { lua: session.luaVersion, rep: `${session.interpreterBin || "lua"} -i`, luarepl: LUAREPL_VERSION },
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: buildToolText(result, null),
      helpers: helpersCatalog,
      context: contextSection,
      reflection: formatReflection(await generateReflection({
        input: params.code,
        output: buildToolText(result, null),
        ok: result.ok,
        ...(result.ok ? {} : { error: result.error }),
        stateKeys: dump.ok ? ((dump.keys as string[]) ?? []) : [],
        prevStateKeys,
        durationMs,
        scriptBytes: Buffer.byteLength(params.code),
        outputBytes: Buffer.byteLength(result.output),
        truncated: false,
        dumpOk: !!(dump as { ok?: boolean }).ok,
      }, rlm ? (prompt: string) => rlm.llmQuery(prompt, { signal }) : undefined)),
      dump: dump.ok
        ? { ok: true, path: dump.path as string, bytes: dump.bytes as number, keyCount: dump.keyCount as number }
        : { ok: false, reason: dump.reason as string },
    });
    if (!result.ok) {
      // RF-07: error propagated as exception -> isError: true in the LLM
      throw new Error(envelope);
    }
    // We keep the FULL envelope in `details.envelope` for the renderer (renderResult)
    // and apply the 50KB / 2000-line gate on `content[0].text` for safety. When the
    // text is truncated we also write the full envelope to `.agent/last-full-output.log`
    // and surface the path so the model can recover the missing tail.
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
        stateKeys: dump.ok ? (dump.keys as string[]) : [],
        truncated: truncation.truncated,
        ...(fullPath ? { fullPath } : {}),
        envelope, // full envelope, used by renderResult for Markdown rendering
      },
    };
  },
  /**
   * Custom TUI rendering for the tool result. Renders the envelope as a
   * Markdown document so the `[INPUT]` ```lua fence is syntax-highlighted
   * (via `cli-highlight`). Falls back to the truncated content text when the
   * envelope is missing in details.
   */
  renderResult(result: AgentToolResult<LuareplDetails>, options: ToolRenderResultOptions | undefined, theme: Theme): Component {
    const envelope = (result.details as LuareplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
        // RF-45: custom renderers must honor ToolRenderResultOptions.expanded —
    // pi only collapses output through the fallback text renderer otherwise.
    // Collapsed is display-only: the full envelope still ships to the model.
    // RF-48: size-based default — large envelopes collapse even when the
    // toggle option is absent (pi 0.84.x passes expanded; older builds may not).
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope),
      1,
      0,
      getMarkdownTheme(),
      undefined,
      { renderLatex: false },
    );
  },
  /**
   * Custom TUI rendering for the in-flight call: shows the script as Lua code
   * so the user sees what is being executed with proper highlighting.
   */
  renderCall(args: { code?: string }, _theme: Theme): Component {
    // RF-31: renderCall emits a brief summary only — the raw script body
    // is rendered (with the [INPUT] tag + Lua syntax highlight) by renderResult
    // via buildEnvelope. Echoing the body here duplicates it in the TUI.
    const code = typeof args?.code === "string" ? args.code : "";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`lua script (${bytes} bytes)`, 0, 0);
  },
};
