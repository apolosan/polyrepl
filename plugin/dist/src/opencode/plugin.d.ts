import { type GenerateText } from "./subllm.js";
import { PolyreplRpc } from "./rpc.js";
/**
 * OpenCode's counterpart of pi's builtin family (ids measured from `ctx.tool.list()` on 2.4.2).
 * Session/worktree/automation/MCP-resource tools, `question`, `skill` and child-agent delegation are
 * host infrastructure with no pi family and are never gated.
 */
export declare const OPENCODE_BUILTIN_TOOLS: readonly ["read", "write", "edit", "patch", "glob", "grep", "shell", "webfetch", "websearch", "generate_image", "generate_video"];
type HookFn = (name: string, cb: (event: any) => unknown) => Promise<unknown>;
interface OpenCodeEvent {
    type: string;
    location?: {
        directory?: string;
    };
    data?: {
        sessionID?: string;
    };
}
interface OpenCodeContext {
    location: {
        directory: string;
    };
    tool: {
        transform(cb: (editor: {
            add(tool: unknown): void;
        }) => void): Promise<unknown>;
        hook?: HookFn;
    };
    command: {
        transform(cb: (editor: {
            add(command: unknown): void;
        }) => void): Promise<unknown>;
    };
    session: {
        synthetic(input: {
            sessionID: string;
            text: string;
        }): Promise<unknown>;
        hook?: HookFn;
    };
    permission?: {
        hook?: HookFn;
    };
    event?: {
        subscribe(o: {
            types?: string[];
            signal?: AbortSignal;
        }): AsyncIterable<OpenCodeEvent>;
    };
    experimental?: {
        generate?: {
            text?: GenerateText;
        };
    };
    rpc?: {
        register?(definition: typeof PolyreplRpc, handlers: Record<string, (input: any) => Promise<unknown>>): Promise<unknown>;
    };
}
export declare function createOpenCodeHost(ctx: OpenCodeContext): Promise<{
    cleanup: () => Promise<void>;
    shim: {
        api: {
            registerTool(tool: import("../claude/pi-shim.js").ShimTool): void;
            registerCommand(name: string, cmd: import("../claude/pi-shim.js").ShimCommand): void;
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
        tools: Map<string, import("../claude/pi-shim.js").ShimTool>;
        commands: Map<string, import("../claude/pi-shim.js").ShimCommand>;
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
            modelRegistry?: import("../rlm/backend.js").HostRegistryLike | undefined;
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
        observeTool(ccName: string): void;
        isActive(ccName: string): boolean;
        emit(event: string, payload: unknown): Promise<{
            results: unknown[];
            notices: import("../claude/pi-shim.js").Notice[];
        }>;
        takeNotices(sessionId?: string): import("../claude/pi-shim.js").Notice[];
        waitForWake(timeoutMs: number): Promise<string | null>;
        takeQueued(sessionId?: string): import("../claude/pi-shim.js").QueuedMessage[];
        hasHandlers: (event: string) => boolean;
    };
}>;
declare const _default: {
    id: string;
    setup: (ctx: OpenCodeContext) => Promise<() => Promise<void>>;
};
export default _default;
