// src/mcp/host-calls.ts
//
// RF-NMCP-005/006: the REQ host-call protocol of the native MCP surface.
//
// The REPL shims (Lua coroutine yield, JS bridge host call, Python kernel
// REQ) send `{kind: "mcp_*", prompt: <JSON>}` over the existing host-call
// channel; this module parses the payload, calls the McpManager and returns a
// JSON string. It NEVER throws and never hangs: every failure becomes a
// structured `{error, error_class}` payload.
const MCP_HOST_KINDS = ["mcp_servers", "mcp_tools", "mcp_call"];
export function isMcpHostKind(kind) {
    return MCP_HOST_KINDS.includes(kind);
}
function errorPayload(errorClass, message) {
    return JSON.stringify({ ok: false, error: message, error_class: errorClass });
}
function parsePayload(prompt) {
    const text = prompt.trim();
    if (text === "")
        return { ok: true, value: {} };
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "payload must be a JSON object" };
        }
        return { ok: true, value: parsed };
    }
    catch {
        return { ok: false, error: "payload is not valid JSON" };
    }
}
function readString(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
}
/**
 * Build the host-call handler for the `mcp_*` kinds. Returns JSON strings so
 * every backend can decode the answer with its own stdlib.
 */
export function createMcpHostCallHandler(manager) {
    return async (req) => {
        if (!isMcpHostKind(req.kind)) {
            return errorPayload("malformed", `unknown MCP host call kind "${req.kind}"`);
        }
        const parsed = parsePayload(req.prompt);
        if (!parsed.ok)
            return errorPayload("malformed", parsed.error);
        if (req.kind === "mcp_servers") {
            return JSON.stringify({ ok: true, servers: manager.listServers() });
        }
        const server = readString(parsed.value.server);
        if (server === null)
            return errorPayload("malformed", "missing or invalid 'server' field");
        if (req.kind === "mcp_tools") {
            try {
                const tools = await manager.tools(server);
                return JSON.stringify({ ok: true, tools });
            }
            catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                const errorClass = err.error_class ?? "rpc";
                return errorPayload(errorClass, message);
            }
        }
        // mcp_call
        const tool = readString(parsed.value.tool);
        if (tool === null)
            return errorPayload("malformed", "missing or invalid 'tool' field");
        const rawArgs = parsed.value.args;
        // Lua encodes an empty table as `[]`; treat it as "no arguments".
        const emptyArray = Array.isArray(rawArgs) && rawArgs.length === 0;
        if (rawArgs !== undefined && !emptyArray && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
            return errorPayload("malformed", "'args' must be a JSON object when present");
        }
        const args = emptyArray ? {} : (rawArgs ?? {});
        const result = await manager.call(server, tool, args);
        return JSON.stringify(result);
    };
}
