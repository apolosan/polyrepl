export interface McpServerConfig {
    name: string;
    transport: "stdio" | "http";
    /** stdio */
    command: string | null;
    args: string[];
    env: Record<string, string>;
    cwd: string | null;
    /** http */
    url: string | null;
    headers: Record<string, string>;
    /** Per-request timeout in ms (default 60_000, pi parity). */
    timeoutMs: number;
    /** Declared to sub-LLMs (pi `directTools`/`exposure: "direct"`). */
    directTools: boolean;
    enabled: boolean;
    hidden: boolean;
    /** Server needs a sign-in the native layer cannot perform (auth/oauth). */
    needsAuth: boolean;
    /** Absolute path of the file that defined the connection fields. */
    source: string;
}
export interface McpConfigResult {
    servers: McpServerConfig[];
    warnings: string[];
}
export declare const MCP_CONFIG_RELATIVE_PATHS: {
    readonly project: readonly ["mcp.json", ".mcp.json", "mcp-adapter.json"];
    readonly user: readonly ["mcp.json", "mcp-adapter.json"];
};
export interface LoadMcpConfigOptions {
    projectRoot: string;
    home?: string;
    /** Injectable reader (tests). Defaults to fs.readFileSync, null on error. */
    readFile?: (filePath: string) => string | null;
    /** Injectable environment for ${VAR} expansion (tests). Defaults to process.env. */
    env?: Record<string, string | undefined>;
}
/**
 * Load and merge every configured MCP server.
 *
 * Merge algorithm: iterate candidates from LOWEST to HIGHEST precedence.
 * Full entries replace the accumulated definition; override-only entries
 * mutate `enabled`/`exposure`/`directTools` of the accumulated definition
 * (pi parity). A final HIGHER-precedence full entry always wins.
 */
export declare function loadMcpConfig(opts: LoadMcpConfigOptions): McpConfigResult;
