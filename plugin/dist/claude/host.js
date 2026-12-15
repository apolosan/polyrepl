// Claude Code host: runs the pi extension entry over the ExtensionAPI shim and translates
// Claude Code's MCP calls, slash command and hooks into the same pi events and tool calls.
import * as fs from "node:fs";
import { createPiShim, toPiToolName, OWN_TOOL_PREFIX } from "./pi-shim.js";
import { claudeCodeModel, createClaudeCodeRegistry, resolvePiSubLlm } from "./llm-registry.js";
/** Strict ISO-8601 (`YYYY-MM-DDTHH:MM:SS[.fff](Z|+HH:MM)`) -> epoch ms; anything else -> undefined. */
const ISO_8601 = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function isoMillis(value) {
    if (typeof value !== "string" || !ISO_8601.test(value))
        return undefined;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
}
function partText(p) {
    if (p?.type === "text")
        return p.text ?? "";
    if (p?.type === "tool_use")
        return `[tool_use ${p.name ?? ""}]`;
    if (p?.type === "tool_result") {
        const c = p.content;
        return typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => x?.text ?? "").join("") : "";
    }
    return "";
}
/**
 * Claude Code transcript JSONL -> pi messages (text only; tool traffic summarized).
 * Pure: the executable specification of the WASM op TRANSCRIPT_MESSAGES. The runtime stays on
 * this TypeScript path: measured 10 ms (V8) vs 48 ms (WASM, JSON marshalling) on a 1 MB transcript.
 */
export function readTranscriptText(raw, now) {
    const out = [];
    for (const line of raw.split("\n")) {
        if (!line.trim())
            continue;
        let entry;
        try {
            entry = JSON.parse(line);
        }
        catch {
            continue;
        }
        const msg = entry?.message;
        if ((entry?.type !== "user" && entry?.type !== "assistant") || msg === null || msg === undefined)
            continue;
        const parts = typeof msg.content === "string" ? [msg.content] : Array.isArray(msg.content) ? msg.content.map(partText) : [];
        const text = parts.filter(Boolean).join("\n");
        if (!text)
            continue;
        const role = msg.role === "assistant" ? "assistant" : "user";
        // pi's own shapes: user content is a string, assistant content is a part array.
        out.push({ role, content: role === "user" ? text : [{ type: "text", text }], timestamp: isoMillis(entry.timestamp) ?? now });
    }
    return out;
}
/** Read a Claude Code transcript file (missing/unreadable -> no messages). */
export function readTranscript(file) {
    if (!file)
        return [];
    let raw;
    try {
        raw = fs.readFileSync(file, "utf8");
    }
    catch {
        return [];
    }
    return readTranscriptText(raw, Date.now());
}
/**
 * MCP requires an object schema at the root; pi accepts discriminated unions (`anyOf` of
 * objects). Flatten such a union: properties merged (literal discriminators become an enum),
 * `required` = the fields every variant requires. The tool's own validation still applies.
 */
export function toMcpInputSchema(schema) {
    const s = JSON.parse(JSON.stringify(schema ?? { type: "object", properties: {} }));
    const variants = s.anyOf ?? s.oneOf;
    if (s.type === "object" || !Array.isArray(variants) || variants.length === 0)
        return { type: "object", properties: {}, ...s };
    const properties = {};
    for (const v of variants) {
        for (const [key, prop] of Object.entries(v.properties ?? {})) {
            const prev = properties[key];
            if ("const" in prop) {
                const values = new Set([...(prev?.enum ?? []), prop.const]);
                properties[key] = { type: prop.type ?? "string", enum: [...values] };
            }
            else if (!prev)
                properties[key] = prop;
        }
    }
    const required = variants
        .map((v) => new Set(v.required ?? []))
        .reduce((acc, set) => new Set([...acc].filter((k) => set.has(k))));
    return { type: "object", properties, ...(required.size ? { required: [...required] } : {}), ...(s.description ? { description: s.description } : {}) };
}
const userFacing = (notices) => notices.map((n) => n.message).filter(Boolean).join("\n");
/** Text a pi `before_agent_start` handler hands back for the model (steering / system / message). */
export function contextFromResults(results) {
    const texts = [];
    for (const r of results) {
        if (!r || typeof r !== "object")
            continue;
        for (const v of [r.steering, r.systemPrompt, r.message?.content, r.message]) {
            if (typeof v === "string" && v.trim()) {
                texts.push(v);
                break;
            }
        }
    }
    return texts;
}
export const blockReason = (results) => {
    for (const r of results) {
        if (r && (r.block === true || r.ok === false))
            return String(r.reason ?? "blocked by polyrepl");
    }
    return undefined;
};
export async function createClaudeHost(opts) {
    const env = opts.env ?? process.env;
    const projectRoot = opts.projectRoot;
    const subLlmChild = env.POLYREPL_SUBLLM === "1";
    let sessionId = env.CLAUDE_CODE_SESSION_ID || `claude-${process.pid}`;
    // Sub-LLM chain (ADR 0026 + RF-CC-PISUB): pi's own registry/model when pi is installed and
    // configured (identical narratives in both hosts), else ANTHROPIC_API_KEY, else `claude -p`.
    const piSubLlm = env.LUAREPL_RLM === "0" ? null : await resolvePiSubLlm({ env, cwd: projectRoot });
    const registry = piSubLlm?.registry ?? (env.LUAREPL_RLM === "0" ? null : createClaudeCodeRegistry({ env }));
    const shim = createPiShim({ projectRoot, sessionId: () => sessionId, registry, model: piSubLlm?.model ?? claudeCodeModel(env) });
    // This process IS the Claude Code host: CLM ownership and host-specific branches key off it.
    process.env.POLYREPL_HOST = "claude-code";
    const { resetClmProviderCacheForTests: resetClmProviderCache } = await import("../clm/provider.js");
    resetClmProviderCache();
    const { default: polyreplExtension } = await import("../index.js");
    polyreplExtension(shim.api);
    const boot = await shim.emit("session_start", { reason: "startup" });
    let pendingNotices = boot.notices;
    const ownToolLabel = `${OWN_TOOL_PREFIX}polyrepl`;
    const deny = (reason) => ({
        json: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } },
    });
    const inactiveReason = (piName) => {
        if (piName === "polyrepl")
            return "polyrepl is OFF (disabled with /polyrepl off). Re-enable it with /polyrepl:polyrepl on; do not retry until then.";
        if (shim.api.getAllTools().find((t) => t.name === piName)?.sourceInfo.source === "builtin") {
            return `Built-in tool ${piName} is disabled by polyrepl (RF-12). Use the polyrepl tool (${ownToolLabel}) for this action, or enable built-ins with /polyrepl:polyrepl builtin on.`;
        }
        return `Extension tool ${piName} is disabled by polyrepl. Use the polyrepl tool (${ownToolLabel}), or enable extensions with /polyrepl:polyrepl extension on.`;
    };
    async function onTurnBoundary(input) {
        const messages = readTranscript(input.transcript_path);
        if (messages.length > 0)
            await shim.emit("context", { messages });
        await shim.emit("turn_end", { sessionId });
    }
    return {
        listTools() {
            return [...shim.tools.values()].map((t) => ({
                name: t.name,
                description: String(t.description ?? t.name),
                inputSchema: toMcpInputSchema(t.parameters),
            }));
        },
        /** pi's per-tool prompt guidelines, delivered as MCP server instructions. */
        instructions() {
            return [...shim.tools.values()]
                .flatMap((t) => (t.promptGuidelines ?? []).map((g) => `- ${g}`))
                .join("\n");
        },
        async callTool(name, args, o = {}) {
            const tool = shim.tools.get(name);
            if (!tool)
                return { content: [{ type: "text", text: `unknown tool: ${name}` }], isError: true };
            const gate = blockReason((await shim.emit("tool_call", { toolName: name, input: args, toolCallId: o.toolCallId })).results);
            if (gate)
                return { content: [{ type: "text", text: gate }], isError: true };
            if (!shim.isActive(name))
                return { content: [{ type: "text", text: inactiveReason(name) }], isError: true };
            try {
                const onUpdate = (partial) => o.onUpdate?.((partial?.content ?? []).map((c) => c.text ?? "").join(""));
                const r = await tool.execute(o.toolCallId ?? `cc-${Date.now()}`, args, o.signal, onUpdate, shim.ctx());
                const content = (r?.content ?? []).map((c) => ({ type: "text", text: String(c.text ?? "") }));
                return { content, isError: r?.isError === true };
            }
            catch (err) {
                return { content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }], isError: true };
            }
        },
        /** Run a registered pi command (`/polyrepl ...`, `/clm ...`); returns what pi would notify. */
        async runCommand(name, args) {
            const cmd = shim.commands.get(name);
            if (!cmd)
                return `unknown command: ${name}`;
            shim.takeNotices();
            const r = (await cmd.handler(args, shim.ctx()));
            const lines = shim.takeNotices().map((n) => n.message);
            if (r && typeof r === "object" && typeof r.text === "string")
                lines.push(r.text);
            return lines.join("\n");
        },
        /**
         * RF-CC-PANEL-01..05: the `/polyrepl` menu model (pi's own panel model); with a row id,
         * applies that row first. Lazy import: the panel module pulls the CLM/i18n graph.
         */
        async panel(rowId, delta = 0) {
            const p = await import("../tools/polyrepl-panel.js");
            const opts = { projectRoot, env };
            if (rowId !== undefined) {
                if (delta !== -1 && delta !== 0 && delta !== 1)
                    throw new Error(`panel: delta must be -1, 0 or 1 (got ${delta})`);
                const row = p.findPanelRow(p.buildPolyreplPanelModel(shim.api, opts), rowId);
                if (!row || row.kind === "readout" || row.kind === "command")
                    throw new Error(`panel: unknown row ${JSON.stringify(rowId.slice(0, 80))}`);
                p.createPolyreplPanelController({ api: shim.api, ...opts }).apply(rowId, delta);
            }
            return p.buildPolyreplPanelModel(shim.api, opts);
        },
        async handleHook(event, input) {
            if (subLlmChild)
                return {};
            const incoming = typeof input.session_id === "string" && input.session_id ? input.session_id : undefined;
            const sessionChanged = incoming !== undefined && incoming !== sessionId;
            if (incoming)
                sessionId = incoming;
            switch (event) {
                case "SessionStart": {
                    const r = input.source === "compact"
                        ? await shim.emit("session_compact", {})
                        : sessionChanged ? await shim.emit("session_start", { reason: input.source ?? "startup" }) : { notices: [] };
                    const msg = userFacing([...pendingNotices, ...r.notices]);
                    pendingNotices = [];
                    const json = msg ? { systemMessage: msg } : {};
                    if (input.source === "compact") {
                        // The CLM document is the curated state of the session: hand it back to the model
                        // right after compaction (hook context is capped at 10k chars; the tail is newest).
                        const { clmSessionId, getClmSnapshotForSession } = await import("../clm/live-context-tool.js");
                        const { isClmEnabled } = await import("../clm/config.js");
                        const doc = isClmEnabled() ? getClmSnapshotForSession(clmSessionId(shim.ctx()))?.text : undefined;
                        if (doc) {
                            const LIMIT = 10_000;
                            const marker = "[polyrepl CLM: head truncated]\n";
                            const additionalContext = doc.length > LIMIT ? marker + doc.slice(-(LIMIT - marker.length)) : doc;
                            json.hookSpecificOutput = { hookEventName: "SessionStart", additionalContext };
                        }
                    }
                    return Object.keys(json).length ? { json } : {};
                }
                case "UserPromptSubmit": {
                    const r = await shim.emit("before_agent_start", { prompt: input.prompt, sessionId, messageType: "user" });
                    const ctxTexts = [...contextFromResults(r.results), ...shim.takeQueued().map((q) => q.text)];
                    const msg = userFacing(r.notices);
                    const json = {};
                    if (ctxTexts.length)
                        json.hookSpecificOutput = { hookEventName: "UserPromptSubmit", additionalContext: ctxTexts.join("\n\n").slice(0, 10_000) };
                    if (msg)
                        json.systemMessage = msg;
                    return Object.keys(json).length ? { json } : {};
                }
                case "PreToolUse": {
                    const ccName = String(input.tool_name ?? "");
                    shim.observeTool(ccName);
                    const piName = toPiToolName(ccName);
                    const r = await shim.emit("tool_call", { toolName: piName, input: input.tool_input, toolCallId: input.tool_use_id });
                    const reason = blockReason(r.results);
                    if (reason)
                        return deny(reason);
                    const builtin = shim.api.getAllTools().find((t) => t.name === piName)?.sourceInfo.source === "builtin";
                    if (builtin && (env.POLYREPL_ENFORCE_EXCLUSIVE === "0" || env.POLYREPL_ENFORCE_EXCLUSIVE === "false"))
                        return {};
                    return shim.isActive(ccName) ? {} : deny(inactiveReason(piName));
                }
                case "PostToolBatch":
                    await onTurnBoundary(input);
                    return {};
                case "Stop": {
                    await onTurnBoundary(input);
                    const wake = shim.takeQueued();
                    // pi's sendMessage({triggerTurn}) -> keep the agent working on the delivered message.
                    if (wake.length && input.stop_hook_active !== true)
                        return { json: { decision: "block", reason: wake.map((q) => q.text).join("\n\n") } };
                    return {};
                }
                case "PreCompact": {
                    const { clmSessionId, getClmSnapshotForSession } = await import("../clm/live-context-tool.js");
                    const snapshot = getClmSnapshotForSession(clmSessionId(shim.ctx()));
                    await shim.emit("session_before_compact", { snapshot, clmEnabled: true });
                    const { isClmEnabled } = await import("../clm/config.js");
                    if (!snapshot?.text || !isClmEnabled())
                        return {};
                    return {
                        stdout: "polyrepl CLM: the curated live-context document below is the authoritative state of this session. " +
                            "Reproduce it VERBATIM as the core of the summary (keep every block id and annotation), then summarize anything newer.\n\n" +
                            snapshot.text,
                    };
                }
                case "SessionEnd":
                    await shim.emit("session_end", { sessionId });
                    await shim.emit("session_shutdown", {});
                    return {};
                default:
                    return {};
            }
        },
        async shutdown() {
            await shim.emit("session_shutdown", {});
        },
        shim,
    };
}
