import type { McpServerConfig } from "./config.js";
export type McpErrorClass = "timeout" | "spawn" | "rpc" | "config" | "auth" | "http" | "unknown_server" | "disabled" | "circuit_open" | "approval_required" | "unknown_tool" | "malformed" | "turn_budget_exhausted" | "budget_unavailable";
export declare class McpTransportError extends Error {
    readonly error_class: McpErrorClass;
    constructor(errorClass: McpErrorClass, message: string);
}
export interface McpTransport {
    /** True while the underlying channel can still be used. */
    readonly alive: boolean;
    request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
    close(): void;
}
export interface StdioTransportOptions {
    projectRoot: string;
    connectTimeoutMs?: number;
}
export declare class StdioTransport implements McpTransport {
    private readonly cfg;
    private readonly opts;
    private child;
    private buffer;
    private nextId;
    private readonly pending;
    private ready;
    private stderrTail;
    private dead;
    constructor(cfg: McpServerConfig, opts: StdioTransportOptions);
    get alive(): boolean;
    private start;
    private onData;
    private failAll;
    private notify;
    request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
    close(): void;
}
export declare class HttpTransport implements McpTransport {
    private readonly cfg;
    private sessionId;
    private initialized;
    private dead;
    constructor(cfg: McpServerConfig);
    get alive(): boolean;
    private post;
    private decode;
    private initialize;
    request(method: string, params: unknown, timeoutMs: number): Promise<unknown>;
    close(): void;
}
