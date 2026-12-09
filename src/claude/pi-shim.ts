// pi ExtensionAPI emulation for the Claude Code host.
//
// The Claude Code MCP server loads THE SAME extension entry (`src/index.ts`) over this
// shim, so every registration, lifecycle handler and in-memory state (helpers re-arm,
// CLM snapshot, tool-activation guard, goal inference) is the pi code path — not a
// re-implementation. Claude Code hooks are forwarded here as pi events.
import { AsyncLocalStorage } from "node:async_hooks";
import * as fs from "node:fs";
import * as path from "node:path";
import type { HostRegistryLike } from "../rlm/backend.js";

/**
 * Claude Code's counterpart of pi's builtin family (read/write/edit/bash/grep/find/ls).
 * Every other non-MCP tool (ToolSearch, Agent, Skill, TodoWrite, AskUserQuestion, web, plan
 * tools...) is host infrastructure with no pi family and is never gated — deferred MCP tools,
 * including polyrepl itself, load through ToolSearch.
 */
export const CC_BUILTIN_TOOLS = ["Bash", "Read", "Edit", "MultiEdit", "Write", "Grep", "Glob", "LS", "NotebookEdit"] as const;

/** MCP prefix of this plugin's own tools: `mcp__plugin_polyrepl_repl__<tool>`. */
export const OWN_TOOL_PREFIX = "mcp__plugin_polyrepl_repl__";

export interface ShimTool {
  name: string;
  description?: string;
  promptGuidelines?: string[];
  parameters?: unknown;
  execute: (id: string, params: any, signal?: AbortSignal, onUpdate?: unknown, ctx?: unknown) => Promise<any> | any;
}
export interface ShimCommand {
  description?: string;
  handler: (args: string, ctx: unknown) => Promise<unknown> | unknown;
}
export interface Notice { message: string; level: string }
export interface QueuedMessage { text: string; triggerTurn: boolean; sessionId?: string }

export interface PiShimOptions {
  projectRoot: string;
  sessionId: () => string;
  /** Session owning a message/notice raised now; undefined = unowned (the next session that drains gets it). Defaults to sessionId. */
  ownerSessionId?: () => string | undefined;
  registry: HostRegistryLike | null;
  model: unknown;
  /** The running host's built-in tool family; defaults to Claude Code's. */
  builtinTools?: readonly string[];
}

/** Map a Claude Code tool name to the name the extension knows (own tools lose the MCP prefix). */
export function toPiToolName(ccName: string): string {
  return ccName.startsWith(OWN_TOOL_PREFIX) ? ccName.slice(OWN_TOOL_PREFIX.length) : ccName;
}

export function createPiShim(opts: PiShimOptions) {
  const tools = new Map<string, ShimTool>();
  const commands = new Map<string, ShimCommand>();
  const handlers = new Map<string, Array<(e: unknown, ctx?: unknown) => unknown>>();
  /** Host tools seen so far (Claude Code built-ins + foreign MCP tools), by source. */
  const hostTools = new Map<string, "builtin" | "extension">((opts.builtinTools ?? CC_BUILTIN_TOOLS).map((n) => [n, "builtin"]));
  /** null = every known tool is active (pi's initial state). */
  let active: Set<string> | null = null;
  /** Notices of the emit() running on this async path; raised outside emit they wait in their session's bucket. */
  const emitScope = new AsyncLocalStorage<Notice[]>();
  const loose = new Map<string, Notice[]>();
  const owner = opts.ownerSessionId ?? opts.sessionId;
  const notify = (n: Notice) => {
    const scoped = emitScope.getStore();
    if (scoped) return void scoped.push(n);
    const sid = owner() ?? "";
    loose.set(sid, [...(loose.get(sid) ?? []), n]);
  };
  const queued: QueuedMessage[] = [];
  /** The single pending idle-wake waiter (asyncRewake hook); a newer one supersedes it. */
  let waiter: ((text: string | null) => void) | null = null;

  const entriesFile = () => path.join(opts.projectRoot, ".agent", "claude", "sessions", opts.sessionId(), "entries.jsonl");
  const readEntries = (): Array<{ type: string; customType?: string; data?: unknown }> => {
    try {
      return fs.readFileSync(entriesFile(), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };

  const allTools = () => [
    ...[...hostTools].map(([name, source]) => ({ name, sourceInfo: { source } })),
    ...[...tools.keys()].map((name) => ({ name, sourceInfo: { source: "extension" } })),
  ];

  const api = {
    registerTool(tool: ShimTool) {
      tools.set(tool.name, tool);
    },
    registerCommand(name: string, cmd: ShimCommand) {
      commands.set(name, cmd);
    },
    on(event: string, handler: (e: unknown, ctx?: unknown) => unknown) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    getAllTools: allTools,
    getActiveTools: () => allTools().map((t) => t.name).filter((n) => active === null || active.has(n)),
    setActiveTools(names: string[]) {
      active = new Set(names);
    },
    appendEntry(customType: string, data: unknown) {
      const file = entriesFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, JSON.stringify({ type: "custom", customType, data, timestamp: Date.now() }) + "\n");
    },
    sendMessage(message: { content?: unknown } | string, options?: { triggerTurn?: boolean }) {
      const c = typeof message === "string" ? message : message?.content;
      const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p.text ?? "").join("") : JSON.stringify(c);
      const triggerTurn = options?.triggerTurn === true;
      // pi's triggerTurn wakes an idle agent: hand the message to the waiting rewake hook.
      if (triggerTurn && waiter) {
        const w = waiter;
        waiter = null;
        w(text);
        return;
      }
      queued.push({ text, triggerTurn, sessionId: owner() });
    },
  };

  const ctx = () => ({
    cwd: opts.projectRoot,
    hasUI: false,
    mode: "rpc",
    ui: {
      notify: (message: string, level = "info") => notify({ message: String(message), level }),
      setStatus: () => undefined,
      setWidget: () => undefined,
    },
    sessionManager: {
      getSessionId: () => opts.sessionId(),
      getBranch: readEntries,
      getEntries: readEntries,
      getCwd: () => opts.projectRoot,
    },
    ...(opts.registry ? { modelRegistry: opts.registry, model: opts.model } : {}),
    get tools() {
      return api.getActiveTools().map((name) => ({ name }));
    },
    getAllTools: allTools,
  });

  return {
    api,
    tools,
    commands,
    ctx,
    /** Record a host tool so the activation guard can see it (foreign MCP tools are the extension family). */
    observeTool(ccName: string) {
      const name = toPiToolName(ccName);
      if (name.startsWith("mcp__") && !hostTools.has(name)) hostTools.set(name, "extension");
    },
    /** Tools outside pi's families (host infrastructure) are always active. */
    isActive(ccName: string): boolean {
      const name = toPiToolName(ccName);
      if (!tools.has(name) && !hostTools.has(name)) return true;
      return active === null || active.has(name);
    },
    /** Run every handler of a pi event; notices raised meanwhile are returned with the results. */
    async emit(event: string, payload: unknown): Promise<{ results: unknown[]; notices: Notice[] }> {
      const notices: Notice[] = [];
      const results: unknown[] = [];
      const c = ctx();
      return emitScope.run(notices, async () => {
        for (const h of handlers.get(event) ?? []) {
          try {
            results.push(await h(payload, c));
          } catch (err) {
            notices.push({ message: `polyrepl ${event} handler failed: ${err instanceof Error ? err.message : String(err)}`, level: "warning" });
          }
        }
        return { results, notices };
      });
    },
    /** Drain notices raised outside emit() (e.g. by a slash command): one session's plus unowned ones, or all. */
    takeNotices(sessionId?: string): Notice[] {
      if (sessionId !== undefined) {
        const n = [...(loose.get("") ?? []), ...(loose.get(sessionId) ?? [])];
        loose.delete("");
        loose.delete(sessionId);
        return n;
      }
      const all = [...loose.values()].flat();
      loose.clear();
      return all;
    },
    /** Resolve with the next triggerTurn message, or null on timeout / when superseded. */
    waitForWake(timeoutMs: number): Promise<string | null> {
      waiter?.(null);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (waiter === settle) waiter = null;
          resolve(null);
        }, timeoutMs);
        const settle = (text: string | null) => {
          clearTimeout(timer);
          resolve(text);
        };
        waiter = settle;
      });
    },
    /** Drain pi's queued messages: one session's plus unowned ones, or all. */
    takeQueued(sessionId?: string): QueuedMessage[] {
      if (sessionId === undefined) return queued.splice(0);
      const isMine = (q: QueuedMessage) => q.sessionId === undefined || q.sessionId === sessionId;
      const mine = queued.filter(isMine);
      const rest = queued.filter((q) => !isMine(q));
      queued.splice(0, queued.length, ...rest);
      return mine;
    },
    hasHandlers: (event: string) => (handlers.get(event)?.length ?? 0) > 0,
  };
}
