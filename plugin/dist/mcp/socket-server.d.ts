import type { McpManager, McpServerStatus } from "./manager.js";
export type SocketTransition = {
    event: "channel_started";
    socketPath: string;
    pid: number;
} | {
    event: "channel_closed";
    socketPath: string;
    reason: string;
} | {
    event: "channel_fallback";
    reason: string;
} | {
    event: "channel_protocol";
    reason: string;
};
export interface McpSocketServerOptions {
    projectRoot: string;
    manager: McpManager;
    /** Shared secret from POLYREPL_MCP_SOCK_TOKEN; generated when absent. */
    token?: string;
    /** Override for tests. */
    socketPath?: string;
    maxFrameBytes?: number;
    /** Close automatically when no client has been connected for this long (0 = never). */
    idleMs?: number;
    /**
     * Keep the host process alive while listening (default true = do NOT). The broker runs
     * this server as its only handle, so it must be referenced there; an in-process host
     * must never be pinned by it.
     */
    unref?: boolean;
    /** RF-CONF-11: every lifecycle transition is observable. */
    onTransition?: (event: SocketTransition) => void;
    /**
     * RF-CONF-16: token comparator seam. Defaults to the constant-time shared
     * helper; a test may inject its own to observe that EVERY frame goes through
     * one fixed-length comparison (never a `!==` short-circuit).
     */
    compareToken?: (received: unknown, expected: string) => boolean;
}
export declare class McpSocketServer {
    readonly socketPath: string;
    readonly token: string;
    private readonly options;
    private readonly maxFrameBytes;
    private server;
    private readonly clients;
    private idleTimer;
    private closed;
    constructor(options: McpSocketServerOptions);
    get activeClients(): number;
    private transition;
    start(): Promise<void>;
    private onConnection;
    private dropClient;
    private scheduleIdleClose;
    private cancelIdleClose;
    private reply;
    private turnFromFrame;
    private handleFrame;
    stop(reason?: string): Promise<void>;
    close(reason?: string): Promise<void>;
}
/** RF-CONF-01 parity helper for the [MCP] section: which channel served the turn. */
export type SocketChannelState = "unix-socket" | "cli" | "off";
export declare function socketChannelState(env?: Record<string, string | undefined>): SocketChannelState;
export type { McpServerStatus };
