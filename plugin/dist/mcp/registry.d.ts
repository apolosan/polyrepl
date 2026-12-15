import type { McpServerConfig } from "./config.js";
export declare const DEFAULT_MAX_DECLARED_TOOLS = 48;
export interface McpToolInfo {
    name: string;
    description?: string;
    inputSchema?: unknown;
}
export interface DeclaredTool {
    /** pi-parity normalized name (`mcp__<server>__<tool>`). */
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    server: string;
    tool: string;
}
export interface ToolIndexEntry {
    server: string;
    tool: string;
}
export declare function normalizeToolName(server: string, tool: string): string;
/**
 * Build the normalized-name index for a server set. Collisions (two distinct
 * server/tool pairs mapping to the same normalized name) get a stable
 * `_<hash4>` suffix derived from the original pair — deterministic across
 * process restarts.
 */
export declare function buildToolIndex(servers: readonly McpServerConfig[], toolsByServer: ReadonlyMap<string, readonly McpToolInfo[]>): Map<string, ToolIndexEntry>;
/**
 * Declared tools for sub-LLM calls: enabled, non-hidden, non-auth servers with
 * `directTools` (or `exposure: "direct"`), sorted by server then tool name, and
 * truncated at `cap` entries (deterministic order).
 */
export declare function declaredToolsFor(servers: readonly McpServerConfig[], toolsByServer: ReadonlyMap<string, readonly McpToolInfo[]>, cap?: number): DeclaredTool[];
