import type { HostRegistryLike } from "../rlm/backend.js";
/**
 * Claude Code's counterpart of pi's builtin family (read/write/edit/bash/grep/find/ls).
 * Every other non-MCP tool (ToolSearch, Agent, Skill, TodoWrite, AskUserQuestion, web, plan
 * tools...) is host infrastructure with no pi family and is never gated — deferred MCP tools,
 * including polyrepl itself, load through ToolSearch.
 */
export declare const CC_BUILTIN_TOOLS: readonly ["Bash", "Read", "Edit", "MultiEdit", "Write", "Grep", "Glob", "LS", "NotebookEdit"];
/** MCP prefix of this plugin's own tools: `mcp__plugin_polyrepl_repl__<tool>`. */
export declare const OWN_TOOL_PREFIX = "mcp__plugin_polyrepl_repl__";
export interface ShimTool {
    name: string;
    description?: string;
    promptGuidelines?: string[];
    parameters?: unknown;
    execute: (id: string, params: any, signal?: AbortSignal, onUpdate?: unknown, ctx?: unknown) => Promise<any> | any;
}
export interface ShimCommand {
    description?: string;
    handler: (args: string, ctx: unknown) => Promise<unknown> | unknown;
}
export interface Notice {
    message: string;
    level: string;
}
export interface QueuedMessage {
    text: string;
    triggerTurn: boolean;
    sessionId?: string;
}
export interface PiShimOptions {
    projectRoot: string;
    sessionId: () => string;
    /** Session owning a message/notice raised now; undefined = unowned (the next session that drains gets it). Defaults to sessionId. */
    ownerSessionId?: () => string | undefined;
    registry: HostRegistryLike | null;
    model: unknown;
    /** The running host's built-in tool family; defaults to Claude Code's. */
    builtinTools?: readonly string[];
}
/** Map a Claude Code tool name to the name the extension knows (own tools lose the MCP prefix). */
export declare function toPiToolName(ccName: string): string;
export declare function createPiShim(opts: PiShimOptions): {
    api: {
        registerTool(tool: ShimTool): void;
        registerCommand(name: string, cmd: ShimCommand): void;
        on(event: string, handler: (e: unknown, ctx?: unknown) => unknown): void;
        getAllTools: () => {
            name: string;
            sourceInfo: {
                source: string;
            };
        }[];
        getActiveTools: () => string[];
        setActiveTools(names: string[]): void;
        appendEntry(customType: string, data: unknown): void;
        sendMessage(message: {
            content?: unknown;
        } | string, options?: {
            triggerTurn?: boolean;
        }): void;
    };
    tools: Map<string, ShimTool>;
    commands: Map<string, ShimCommand>;
    ctx: () => {
        tools: {
            name: string;
        }[];
        getAllTools: () => {
            name: string;
            sourceInfo: {
                source: string;
            };
        }[];
        modelRegistry?: HostRegistryLike | undefined;
        model?: unknown;
        cwd: string;
        hasUI: boolean;
        mode: string;
        ui: {
            notify: (message: string, level?: string) => undefined;
            setStatus: () => undefined;
            setWidget: () => undefined;
        };
        sessionManager: {
            getSessionId: () => string;
            getBranch: () => Array<{
                type: string;
                customType?: string;
                data?: unknown;
            }>;
            getEntries: () => Array<{
                type: string;
                customType?: string;
                data?: unknown;
            }>;
            getCwd: () => string;
        };
    };
    /** Record a host tool so the activation guard can see it (foreign MCP tools are the extension family). */
    observeTool(ccName: string): void;
    /** Tools outside pi's families (host infrastructure) are always active. */
    isActive(ccName: string): boolean;
    /** Run every handler of a pi event; notices raised meanwhile are returned with the results. */
    emit(event: string, payload: unknown): Promise<{
        results: unknown[];
        notices: Notice[];
    }>;
    /** Drain notices raised outside emit() (e.g. by a slash command): one session's plus unowned ones, or all. */
    takeNotices(sessionId?: string): Notice[];
    /** Resolve with the next triggerTurn message, or null on timeout / when superseded. */
    waitForWake(timeoutMs: number): Promise<string | null>;
    /** Drain pi's queued messages: one session's plus unowned ones, or all. */
    takeQueued(sessionId?: string): QueuedMessage[];
    hasHandlers: (event: string) => boolean;
};
