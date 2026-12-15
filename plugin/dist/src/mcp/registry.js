// src/mcp/registry.ts
//
// RF-NMCP-007: pi-parity tool naming (`mcp__<server>__<tool>`, every character
// outside [A-Za-z0-9_] replaced by `_`, colliding names suffixed with a stable
// hash) so sub-LLM prompts and evals match the host's conventions.
//
// RF-NMCP-009: declared-tool policy — only enabled, non-hidden, non-auth
// servers marked `directTools` are declared to sub-LLMs; everything else stays
// reachable through the meta-tool (`mcp_call`). The declared list is capped
// (DEFAULT_MAX_DECLARED_TOOLS) to protect the sub-LLM context window.
export const DEFAULT_MAX_DECLARED_TOOLS = 48;
function normalizePart(value) {
    return value.replace(/[^A-Za-z0-9_]/g, "_");
}
/** djb2 — small, stable, deterministic (collision suffix only). */
function hash4(value) {
    let h = 5381;
    for (let i = 0; i < value.length; i++)
        h = ((h << 5) + h + value.charCodeAt(i)) >>> 0;
    return h.toString(16).padStart(8, "0").slice(0, 4);
}
export function normalizeToolName(server, tool) {
    return `mcp__${normalizePart(server)}__${normalizePart(tool)}`;
}
/**
 * Build the normalized-name index for a server set. Collisions (two distinct
 * server/tool pairs mapping to the same normalized name) get a stable
 * `_<hash4>` suffix derived from the original pair — deterministic across
 * process restarts.
 */
export function buildToolIndex(servers, toolsByServer) {
    const index = new Map();
    const pairs = [];
    for (const server of servers) {
        for (const tool of toolsByServer.get(server.name) ?? []) {
            pairs.push({ server: server.name, tool: tool.name });
        }
    }
    pairs.sort((a, b) => (a.server === b.server ? a.tool.localeCompare(b.tool) : a.server.localeCompare(b.server)));
    for (const pair of pairs) {
        const base = normalizeToolName(pair.server, pair.tool);
        if (!index.has(base)) {
            index.set(base, pair);
            continue;
        }
        index.set(`${base}_${hash4(`${pair.server}\u0000${pair.tool}`)}`, pair);
    }
    return index;
}
/**
 * Declared tools for sub-LLM calls: enabled, non-hidden, non-auth servers with
 * `directTools` (or `exposure: "direct"`), sorted by server then tool name, and
 * truncated at `cap` entries (deterministic order).
 */
export function declaredToolsFor(servers, toolsByServer, cap = DEFAULT_MAX_DECLARED_TOOLS) {
    const out = [];
    const eligible = servers
        .filter((s) => s.enabled && !s.hidden && !s.needsAuth && s.directTools)
        .sort((a, b) => a.name.localeCompare(b.name));
    for (const server of eligible) {
        const tools = [...(toolsByServer.get(server.name) ?? [])].sort((a, b) => a.name.localeCompare(b.name));
        for (const tool of tools) {
            if (out.length >= cap)
                return out;
            out.push({
                name: normalizeToolName(server.name, tool.name),
                description: tool.description && tool.description.length > 0 ? tool.description : `MCP tool ${tool.name} on server ${server.name}`,
                parameters: tool.inputSchema && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema)
                    ? tool.inputSchema
                    : { type: "object", properties: {} },
                server: server.name,
                tool: tool.name,
            });
        }
    }
    return out;
}
