import type { McpConfigResult, McpServerConfig } from "./config.js";
import { type DeclaredTool, type McpToolInfo } from "./registry.js";
import { type McpErrorClass, type McpTransport } from "./transport.js";
export interface McpCallResult {
    ok: boolean;
    /** Flattened text payload (or JSON for structured content). */
    text: string;
    content?: unknown;
    error?: string;
    error_class?: McpErrorClass;
}
export interface McpServerStatus {
    name: string;
    transport: "stdio" | "http";
    enabled: boolean;
    hidden: boolean;
    needsAuth: boolean;
    directTools: boolean;
    connected: boolean;
    toolCount: number;
    source: string;
}
export interface McpManagerOptions {
    projectRoot: string;
    idleMs?: number;
    connectTimeoutMs?: number;
    journalPath?: string;
    maxDeclaredTools?: number;
    /**
     * RF-NMCP-022: total wall-clock budget for ONE `declaredTools()` pass.
     * Defaults to {@link DEFAULT_DECLARE_BUDGET_MS}. A mute server can never hold
     * the declaration longer than this, no matter how many servers are pending.
     */
    declareBudgetMs?: number;
    /**
     * RF-NMCP-021: how long a server that failed to connect/list during a
     * declaration is skipped WITHOUT being contacted again. Defaults to
     * {@link DEFAULT_DECLARE_COOLDOWN_MS}. After it elapses the server is retried
     * exactly once (half-open), so a recovered server is re-adopted.
     */
    declareCooldownMs?: number;
    /** Injectable clock (tests). */
    now?: () => number;
    /** Injectable config loader (tests / per-call refresh). */
    loadConfig?: () => McpConfigResult;
    /** Injectable transport factory (tests). */
    transportFactory?: (cfg: McpServerConfig) => McpTransport;
    /** Disable the background idle timer (tests). */
    autoSweep?: boolean;
}
/**
 * RF-NMCP-022: total budget for one declaration pass. Chosen well below the
 * per-server request timeout (60 s) so a mute server cannot inflate a turn;
 * a healthy local server needs < 5 s even on a cold start.
 */
export declare const DEFAULT_DECLARE_BUDGET_MS = 3000;
/**
 * RF-NMCP-021: how long a server that failed during declaration stays skipped.
 * Long enough to cover the four sub-LLM calls of a turn and several turns,
 * short enough that a transient failure recovers within a session.
 */
export declare const DEFAULT_DECLARE_COOLDOWN_MS = 300000;
export declare class McpManager {
    private readonly options;
    private readonly connections;
    private readonly connecting;
    private readonly states;
    private calls;
    private sweepTimer;
    constructor(options: McpManagerOptions);
    private now;
    private config;
    private journal;
    private state;
    /**
     * RF-NMCP-022: resolve `p` within `budgetMs`, or reject with a typed timeout.
     *
     * The underlying operation is deliberately NOT cancelled: StdioTransport
     * closes its own socket when its request timer fires, so the loser settles on
     * its own and nothing is leaked unbounded. This is what makes the budget
     * independent of the transport implementation (and therefore testable with an
     * injected transport that ignores the timeout argument).
     */
    private withinBudget;
    listServers(): McpServerStatus[];
    stats(): {
        live: number;
        calls: number;
    };
    private createTransport;
    /**
     * Single-flight connect: concurrent callers share one attempt.
     *
     * @param budgetMs RF-NMCP-022: when supplied, the `tools/list` request uses
     *   `min(cfg.timeoutMs, budgetMs)` so a bounded declaration closes the real
     *   transport promptly instead of leaving it to the full per-server timeout.
     */
    private connect;
    private fail;
    tools(name: string, budgetMs?: number): Promise<McpToolInfo[]>;
    /**
     * RF-NMCP-019: known tool names for a server — the LIVE connection first
     * (fresh at connect time), then the persisted catalog cache. Synchronous so
     * the envelope section and the sub-LLM meta-tool can use it without I/O.
     */
    toolNames(server: string): string[];
    /** Test seam: force-drop a live connection without touching the process table. */
    killForTests(name: string): void;
    call(server: string, tool: string, args: Record<string, unknown>, opts?: {
        turn?: import("./turn-budget.js").McpTurnBudget | null;
    }): Promise<McpCallResult>;
    /** Resolve a pi-parity normalized tool name (`mcp__server__tool`) and call it. */
    callNormalized(normalizedName: string, args: Record<string, unknown>): Promise<McpCallResult>;
    private toolIndex;
    /**
     * Tools declared to sub-LLMs (RF-NMCP-009). Reads the persisted catalog
     * first (audit P-05); a server without a cached catalog is connected lazily
     * and its tools cached for the next session.
     *
     * RF-NMCP-021/022/023: the pass is bounded and fail-fast.
     *   - Pass 1 resolves every server that is already live or catalogued (free).
     *   - Pass 2 contacts the remainder with ONE fair slice of the total budget
     *     each, so a mute server cannot starve the others.
     *   - A server that fails is remembered for `declareCooldownMs` and skipped
     *     WITHOUT any I/O on subsequent calls; the failure is journaled.
     *   - The budget uses WALL-CLOCK time (a latency bound), while the cooldown
     *     uses the injectable clock (a policy clock) so expiry stays testable.
     */
    declaredTools(): Promise<DeclaredTool[]>;
    private catalogPath;
    private readCatalogAll;
    private readCatalog;
    private writeCatalog;
    stop(name: string, reason?: string): Promise<void>;
    sweepIdle(): Promise<void>;
    shutdown(): Promise<void>;
}
