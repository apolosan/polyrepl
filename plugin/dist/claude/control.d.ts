import * as net from "node:net";
import type { Env } from "./llm-registry.js";
export type ControlRequest = {
    op: "hook";
    event: string;
    input: Record<string, unknown>;
} | {
    op: "command";
    name: string;
    args: string;
} | {
    op: "wake";
    timeoutMs: number;
} | {
    op: "panel";
    rowId?: string;
    delta?: number;
};
/**
 * The owning Claude Code process id. Measured (Claude Code 2.1.332): `CLAUDE_PID` is
 * inherited from an outer session and is NOT reliable; `CLAUDE_CODE_MESSAGING_SOCKET`
 * (`/tmp/cc-socks/<pid>.sock`) names the real process in both MCP servers and hooks.
 */
export declare function claudeProcessKey(env: Env, fallbackPid: number): string;
export declare function controlSocketPath(key: string, env?: Env): string;
export declare function serveControl(socketPath: string, handle: (req: ControlRequest) => Promise<unknown>): net.Server;
/** Send one request; resolves null when no server listens (caller falls back in-process). */
export declare function requestControl(socketPath: string, req: ControlRequest, timeoutMs: number): Promise<{
    ok: boolean;
    result?: any;
    error?: string;
} | null>;
