import { type McpTurnBudget } from "../mcp/turn-budget.js";
export interface JuliaExecuteResult {
    ok: boolean;
    value: string;
    error?: string;
}
/** RF-NMCP-020: per-turn MCP budget published to the `mcp_call` CLI shim. */
export interface JuliaSessionOptions {
    mcpTurnProvider?: () => McpTurnBudget | null;
    /** RF-CONF-08: current broker socket (per turn, so a late-started broker still applies). */
    mcpSocketProvider?: () => string | null;
    mcpSocketTokenProvider?: () => string | null;
}
export declare class JuliaReplSession {
    private readonly opts;
    private child;
    private buf;
    private pending;
    readonly projectRoot: string;
    private readonly statePath;
    constructor(projectRoot?: string, opts?: JuliaSessionOptions);
    start(): void;
    /** RF-SEAM-01: live bridge pid; undefined before the spawn and after kill(). */
    get pid(): number | undefined;
    /** RF-3102: drop frameless noise, but never trim an in-flight frame (that loses its header). */
    private boundBuffer;
    private rejectPending;
    private drainSentinels;
    execute(code: string, timeoutMs?: number, signal?: AbortSignal): Promise<JuliaExecuteResult>;
    /**
     * RF-NMCP-020: the Julia bridge runs `mcp_call` through the one-shot CLI in a
     * child process; the per-turn budget travels via ENV. The prefix is a
     * self-contained block (scope-free) so the user's last-expression value and
     * stdout are byte-identical to the unwrapped code; an empty turn must reset
     * stale values from a previous polyrepl execution.
     */
    private withMcpTurn;
    kill(): void;
}
export declare function getJuliaSession(projectRoot?: string): JuliaReplSession;
export declare function resetJuliaSessionsForTests(): void;
