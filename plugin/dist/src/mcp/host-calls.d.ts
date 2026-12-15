import type { McpManager } from "./manager.js";
declare const MCP_HOST_KINDS: readonly ["mcp_servers", "mcp_tools", "mcp_call"];
export type McpHostKind = (typeof MCP_HOST_KINDS)[number];
export declare function isMcpHostKind(kind: string): kind is McpHostKind;
/**
 * Build the host-call handler for the `mcp_*` kinds. Returns JSON strings so
 * every backend can decode the answer with its own stdlib.
 */
export declare function createMcpHostCallHandler(manager: McpManager): (req: {
    kind: string;
    prompt: string;
}) => Promise<string>;
export {};
