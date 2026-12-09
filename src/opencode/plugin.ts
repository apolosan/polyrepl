// OpenCode V2 server plugin (docs/opencode_plugin.html): runs THE SAME extension entry as pi and
// Claude Code over the ExtensionAPI shim, registers its tools and slash commands through the plugin
// context, and maps OpenCode's hooks and session events onto pi's events. A plain `{ id, setup }`
// object: `Plugin.define` is the identity function (measured on @opencode/plugin 2.4.2), so
// `@opencode/plugin` is not a runtime dependency.
import { AsyncLocalStorage } from "node:async_hooks";
import { createPiShim } from "../claude/pi-shim.js";
import { blockReason, contextFromResults, toMcpInputSchema } from "../claude/host.js";
import { claudeCodeModel, createClaudeCodeRegistry, resolvePiSubLlm } from "../claude/llm-registry.js";
import { createOpenCodeRegistry, openCodeModel, type GenerateText, type OpenCodeModelRef } from "./subllm.js";
import { PolyreplRpc } from "./rpc.js";

/**
 * OpenCode's counterpart of pi's builtin family (ids measured from `ctx.tool.list()` on 2.4.2).
 * Session/worktree/automation/MCP-resource tools, `question`, `skill` and child-agent delegation are
 * host infrastructure with no pi family and are never gated.
 */
export const OPENCODE_BUILTIN_TOOLS = ["read", "write", "edit", "patch", "glob", "grep", "shell", "webfetch", "websearch", "generate_image", "generate_video"] as const;

/** The subset of the OpenCode V2 plugin context this adapter uses (domains past P1 are optional). */
interface OpenCodeToolContext {
  sessionID: string;
  id: string;
  signal?: AbortSignal;
  progress?: (update: Record<string, unknown>) => Promise<void>;
}
type HookFn = (name: string, cb: (event: any) => unknown) => Promise<unknown>;
interface OpenCodeEvent { type: string; location?: { directory?: string }; data?: { sessionID?: string } }
interface OpenCodeContext {
  location: { directory: string };
  tool: { transform(cb: (editor: { add(tool: unknown): void }) => void): Promise<unknown>; hook?: HookFn };
  command: { transform(cb: (editor: { add(command: unknown): void }) => void): Promise<unknown> };
  session: { synthetic(input: { sessionID: string; text: string }): Promise<unknown>; hook?: HookFn };
  permission?: { hook?: HookFn };
  event?: { subscribe(o: { types?: string[]; signal?: AbortSignal }): AsyncIterable<OpenCodeEvent> };
  experimental?: { generate?: { text?: GenerateText } };
  rpc?: { register?(definition: typeof PolyreplRpc, handlers: Record<string, (input: any) => Promise<unknown>>): Promise<unknown> };
}

type PiMessage = { role: "user" | "assistant"; content: Array<{ type: "text"; text: string }>; timestamp: number };

/** OpenCode request messages -> pi messages (user/assistant text; tool calls labelled as the Claude host does). */
function toPiMessages(messages: unknown): PiMessage[] {
  const now = Date.now();
  return (Array.isArray(messages) ? messages : []).flatMap((m: { role?: string; content?: unknown }) => {
    if (m?.role !== "user" && m?.role !== "assistant") return [];
    const raw = typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content : [];
    const content = raw.flatMap((p: { type?: string; text?: string; name?: string }) =>
      p?.type === "text" ? [{ type: "text" as const, text: String(p.text ?? "") }] : p?.type === "tool-call" ? [{ type: "text" as const, text: `[tool_use ${p.name ?? ""}]` }] : []);
    return content.length ? [{ role: m.role, content, timestamp: now }] : [];
  });
}

const joinText = (r: { content?: Array<{ text?: string }> } | undefined) => (r?.content ?? []).map((c) => c.text ?? "").join("");
const enforceOff = () => process.env.POLYREPL_ENFORCE_EXCLUSIVE === "0" || process.env.POLYREPL_ENFORCE_EXCLUSIVE === "false";

export async function createOpenCodeHost(ctx: OpenCodeContext) {
  const env = process.env;
  const projectRoot = ctx.location.directory;
  // One plugin instance serves every session of a location: each hook/call runs in its session's async context (RF-OC-09).
  const current = new AsyncLocalStorage<string>();
  // Outside any hook (e.g. a timer) the id is the last session seen, and what is raised there is unowned.
  let lastSession = `opencode-${process.pid}`;
  const inSession = <T>(sid: string, fn: () => T): T => {
    lastSession = sid;
    return current.run(sid, fn);
  };
  // P3-2 sub-LLM chain: OpenCode's generate API with the session's model (updated in place by the
  // context hook); without it pi's own registry; else ANTHROPIC_API_KEY / `claude -p`.
  const sessionModel = openCodeModel(undefined);
  const generate = ctx.experimental?.generate?.text;
  const sub = env.LUAREPL_RLM === "0"
    ? null
    : generate
      ? { registry: createOpenCodeRegistry((input) => generate(input)), model: sessionModel }
      : (await resolvePiSubLlm({ env, cwd: projectRoot })) ?? { registry: createClaudeCodeRegistry({ env }), model: claudeCodeModel(env) };
  const shim = createPiShim({ projectRoot, sessionId: () => current.getStore() ?? lastSession, ownerSessionId: () => current.getStore(), registry: sub?.registry ?? null, model: sub?.model, builtinTools: OPENCODE_BUILTIN_TOOLS });

  // This process IS the OpenCode host: CLM ownership keys off it (RF-OC-CLM-OWN-01).
  process.env.POLYREPL_HOST = "opencode";
  const { resetClmProviderCacheForTests: resetClmProviderCache } = await import("../clm/provider.js");
  resetClmProviderCache();
  const { default: polyreplExtension } = await import("../index.js");
  polyreplExtension(shim.api as never);
  await shim.emit("session_start", { reason: "startup" });

  const isBuiltin = (name: string) => shim.api.getAllTools().find((t) => t.name === name)?.sourceInfo.source === "builtin";
  /** Hidden from / denied to the model: inactive per pi's active set, unless the built-in gate is switched off. */
  const gated = (name: string) => !shim.isActive(name) && !(isBuiltin(name) && enforceOff());
  const inactiveReason = (name: string) =>
    name === "polyrepl"
      ? "polyrepl is OFF (disabled with /polyrepl off). Re-enable it with /polyrepl on; do not retry until then."
      : `Built-in tool ${name} is disabled by polyrepl (RF-12). Use the polyrepl tool for this action, or enable built-ins with /polyrepl builtin on.`;
  /** System text per session: before_agent_start output of its last prompt plus pi's non-triggering messages. */
  const sessionContext = new Map<string, string[]>();
  const pendingContext = new Map<string, string[]>();

  await ctx.tool.transform((editor) => {
    for (const t of shim.tools.values()) {
      const guidelines = (t.promptGuidelines ?? []).map((g) => `- ${g}`).join("\n");
      editor.add({
        name: t.name,
        description: [t.description ?? t.name, guidelines].filter(Boolean).join("\n\n"),
        input: toMcpInputSchema(t.parameters as Record<string, unknown> | undefined),
        execute: (input: unknown, c: OpenCodeToolContext) => inSession(c.sessionID, async () => {
          const gate = blockReason((await shim.emit("tool_call", { toolName: t.name, input, toolCallId: c.id })).results);
          if (gate || !shim.isActive(t.name)) return { content: gate ?? inactiveReason(t.name), metadata: { isError: true } };
          const onUpdate = (partial: { content?: Array<{ text?: string }> }) => void c.progress?.({ status: joinText(partial) }).catch(() => undefined);
          try {
            const r = await t.execute(c.id, input, c.signal, onUpdate, shim.ctx());
            return { content: joinText(r), metadata: { isError: r?.isError === true } };
          } catch (err) {
            return { content: err instanceof Error ? err.message : String(err), metadata: { isError: true } };
          }
        }),
      });
    }
  });

  await ctx.command.transform((editor) => {
    for (const [name, cmd] of shim.commands) {
      editor.add({
        name,
        description: cmd.description,
        execute: ({ sessionID, prompt }: { sessionID: string; prompt: { text?: string } }) => inSession(sessionID, async () => {
          shim.takeNotices(sessionID);
          const r = (await cmd.handler(prompt.text ?? "", shim.ctx())) as { text?: unknown } | undefined;
          const lines = shim.takeNotices(sessionID).map((n) => n.message);
          if (r && typeof r === "object" && typeof r.text === "string") lines.push(r.text);
          const text = lines.filter(Boolean).join("\n");
          if (text) await ctx.session.synthetic({ sessionID, text });
        }),
      });
    }
  });

  // P2-1: prompt admission -> before_agent_start (RF-12 baseline, lockout guard, goal, steering).
  await ctx.session.hook?.("prompt", (e: { sessionID: string; prompt?: { text?: string } }) => inSession(e.sessionID, async () => {
    const sessionId = e.sessionID;
    const r = await shim.emit("before_agent_start", { prompt: e.prompt?.text ?? "", sessionId, messageType: "user" });
    const texts = [...(pendingContext.get(sessionId) ?? []), ...contextFromResults(r.results), ...r.notices.map((n) => n.message).filter(Boolean)];
    pendingContext.delete(sessionId);
    sessionContext.set(sessionId, texts);
  }));

  // P2-1/P2-2: every model call of the session gets its system text; inactive tools are hidden.
  // P3-1: the conversation feeds pi's `context` event (CLM snapshot + mirror of this session).
  await ctx.session.hook?.("context", (e: { sessionID: string; model?: OpenCodeModelRef; system: Array<{ type: string; text: string }>; messages?: unknown; tools: Record<string, unknown> }) => inSession(e.sessionID, async () => {
    for (const text of sessionContext.get(e.sessionID) ?? []) e.system.push({ type: "text", text });
    for (const name of Object.keys(e.tools)) if (gated(name)) delete e.tools[name];
    if (e.model?.id) Object.assign(sessionModel, openCodeModel(e.model));
    const messages = toPiMessages(e.messages);
    if (messages.length) await shim.emit("context", { messages });
  }));

  // P3-1: with CLM on, the curated CLM document IS the checkpoint summary (pi's session_before_compact override).
  await ctx.session.hook?.("compaction", (e: { sessionID: string; result?: { summary: string } }) => inSession(e.sessionID, async () => {
    // The location root, not process.cwd(): one OpenCode server serves many directories.
    const [{ clmSessionId, getClmSnapshotForSession }, { currentClmProvider }, { recallClmActive }] = await Promise.all([import("../clm/live-context-tool.js"), import("../clm/provider.js"), import("../clm/clm-flag.js")]);
    const snapshot = getClmSnapshotForSession(clmSessionId(shim.ctx() as never));
    await shim.emit("session_before_compact", { snapshot, clmEnabled: true });
    const clmOn = currentClmProvider(projectRoot).owner === "polyrepl" && recallClmActive(projectRoot) !== "off";
    if (snapshot?.text && clmOn) e.result = { summary: snapshot.text };
  }));

  // P2-2: a call to a hidden built-in (stale transcript, delegated child agent) is denied with the reason.
  await ctx.permission?.hook?.("evaluate", (e: { sessionID: string; action: string; effect: string; message?: string }) => {
    if (!isBuiltin(e.action) || !gated(e.action)) return;
    e.effect = "deny";
    e.message = inactiveReason(e.action);
  });

  await ctx.tool.hook?.("execute.before", async (e: { tool: string; sessionID: string; id: string; input: unknown }) => {
    if (shim.tools.has(e.tool)) return; // own tools emit tool_call in their executor
    await inSession(e.sessionID, () => shim.emit("tool_call", { toolName: e.tool, input: e.input, toolCallId: e.id }));
  });

  // P2-3: idle -> turn_end; pi's sendMessage: triggerTurn wakes the session, the rest waits for its next prompt.
  await ctx.session.hook?.("experimental.idle", (e: { sessionID: string }) => inSession(e.sessionID, async () => {
    await shim.emit("turn_end", { sessionId: e.sessionID });
    for (const q of shim.takeQueued(e.sessionID)) {
      if (q.triggerTurn) await ctx.session.synthetic({ sessionID: e.sessionID, text: q.text });
      else pendingContext.set(e.sessionID, [...(pendingContext.get(e.sessionID) ?? []), q.text]);
    }
  }));

  // P4: the TUI picker's RPC — pi's own panel model; with a row, applies it first (validated: the
  // controller ignores unknown rows silently, so a bad call must fail loudly instead).
  await ctx.rpc?.register?.(PolyreplRpc, {
    panel: async (input: { rowId?: string; delta?: number } = {}) => {
      const p = await import("../tools/polyrepl-panel.js");
      const opts = { projectRoot, env };
      if (input.rowId !== undefined) {
        const delta = input.delta ?? 0;
        if (delta !== -1 && delta !== 0 && delta !== 1) throw new Error(`panel: delta must be -1, 0 or 1 (got ${delta})`);
        const row = p.findPanelRow(p.buildPolyreplPanelModel(shim.api, opts), input.rowId);
        if (!row || row.kind === "readout" || row.kind === "command") throw new Error(`panel: unknown row ${JSON.stringify(input.rowId.slice(0, 80))}`);
        p.createPolyreplPanelController({ api: shim.api, ...opts }).apply(input.rowId, delta);
      }
      return { model: p.buildPolyreplPanelModel(shim.api, opts) };
    },
  });

  // P2-3: session lifecycle events of this location.
  const abort = new AbortController();
  const LIFECYCLE: Record<string, (sid: string) => Promise<unknown>> = {
    "session.created": () => shim.emit("session_start", { reason: "new" }),
    "session.compaction.ended": () => shim.emit("session_compact", {}),
    "session.deleted": (sid) => {
      sessionContext.delete(sid);
      pendingContext.delete(sid);
      return shim.emit("session_end", { sessionId: sid });
    },
  };
  if (ctx.event) {
    const stream = ctx.event.subscribe({ types: Object.keys(LIFECYCLE), signal: abort.signal });
    void (async () => {
      for await (const ev of stream) {
        if (abort.signal.aborted) break;
        const sid = ev.data?.sessionID;
        const handler = LIFECYCLE[ev.type];
        if (!handler || !sid || (ev.location?.directory && ev.location.directory !== projectRoot)) continue;
        await inSession(sid, () => handler(sid));
      }
    })().catch(() => undefined);
  }

  let closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    abort.abort();
    await shim.emit("session_shutdown", {});
  };
  return { cleanup, shim };
}

export default {
  id: "polyrepl",
  setup: async (ctx: OpenCodeContext) => (await createOpenCodeHost(ctx)).cleanup,
};
