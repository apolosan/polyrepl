import { type McpTurnBudget } from "../mcp/turn-budget.js";
export interface SbclExecuteResult {
    ok: boolean;
    value: string;
    error?: string;
}
/** RF-NMCP-020: per-turn MCP budget published to the `mcp-call` CLI shim. */
export interface SbclSessionOptions {
    mcpTurnProvider?: () => McpTurnBudget | null;
    /** RF-CONF-08: current broker socket (per turn, so a late-started broker still applies). */
    mcpSocketProvider?: () => string | null;
    mcpSocketTokenProvider?: () => string | null;
}
export declare class SbclReplSession {
    private readonly opts;
    private child;
    private buf;
    private pending;
    readonly projectRoot: string;
    private readonly statePath;
    constructor(projectRoot?: string, opts?: SbclSessionOptions);
    start(): void;
    /** RF-SEAM-01: live bridge pid; undefined before the spawn and after kill(). */
    get pid(): number | undefined;
    /** RF-3102: drop frameless noise, but never trim an in-flight frame (that loses its header). */
    private boundBuffer;
    private rejectPending;
    private drainSentinels;
    execute(code: string, timeoutMs?: number, signal?: AbortSignal): Promise<SbclExecuteResult>;
    /**
     * RF-NMCP-020: `mcp-call` shells out to the one-shot CLI, so the per-turn
     * budget travels via the process environment (`sb-posix:setenv`, inherited by
     * `uiop:run-program`). A leading form keeps the user code's last value intact
     * and resets stale values when a non-polyrepl caller uses the session.
     */
    private withMcpTurn;
    kill(): void;
}
export declare function getSbclSession(projectRoot?: string): SbclReplSession;
export declare function resetSbclSessionsForTests(): void;
