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
import { buildEnvelope } from "../repl/envelope.js";
import { appendEvent } from "../repl/journal.js";
import { LuaReplSession } from "../repl/session.js";
import { createHostRegistryBackend } from "../rlm/backend.js";
import { createRlm, type Rlm } from "../rlm/llm-query.js";
import { buildToolText, type TruncationShape } from "./format.js";

export const LUAREPL_VERSION = "0.3.0";

const sessions = new Map<string, LuaReplSession>();

/** RF-12: guard injected by the factory — applies `deactivate` on every turn (usage invariant). */
let builtinGuard: (() => void) | null = null;
export function setBuiltinGuard(fn: () => void): void {
  builtinGuard = fn;
}

/** Tests: clear singletons (kill any live subprocesses) between tmpdirs. */
export function resetSessionsForTests(): void {
  for (const s of sessions.values()) s.kill();
  sessions.clear();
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
    "File I/O via io.open/os.execute inside the REPL. Limits: configurable timeout, output truncated at 50KB / 2000 lines.",
  promptSnippet: "Execute Lua code in a persistent REPL (exclusive action environment)",
  promptGuidelines: [
    "Use luarepl for EVERY action on the system (file read/write/edit/search/execution/build/tests/git) — it replaces granular tools.",
    "Use luarepl state rules: keep data in Lua variables (AGENT_STATE persists across turns); print only what you need to see.",
    "Use luarepl for inspection discipline: check metadata first (#t, type(t), sliced previews), never dump raw data.",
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
    const envelope = buildEnvelope({
      env: { lua: session.luaVersion, rep: `${session.interpreterBin || "lua"} -i`, luarepl: LUAREPL_VERSION },
      stateKeys,
      agentVersion: session.agentVersion,
      input: params.code,
      output: buildToolText(result, null),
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
  renderResult(result: AgentToolResult<LuareplDetails>, _options: ToolRenderResultOptions, theme: Theme): Component {
    const envelope = (result.details as LuareplDetails | undefined)?.envelope
      ?? result.content.find((c) => c.type === "text")?.text
      ?? "";
    return new Markdown(envelope, 1, 0, getMarkdownTheme(), undefined, { renderLatex: false });
  },

  /**
   * Custom TUI rendering for the in-flight call: shows the script as Lua code
   * so the user sees what is being executed with proper highlighting.
   */
  renderCall(args: { code?: string }, _theme: Theme): Component {
    const code = typeof args?.code === "string" ? args.code : "";
    return new Text(code, 0, 0);
  },
};
