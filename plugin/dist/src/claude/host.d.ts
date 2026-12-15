import { type Notice } from "./pi-shim.js";
import { type Env } from "./llm-registry.js";
export interface McpToolDef {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}
export interface ToolCallResult {
    content: Array<{
        type: "text";
        text: string;
    }>;
    isError?: boolean;
}
/** A hook's answer: `json` goes to stdout as the hook JSON, `stdout` as plain text (PreCompact). */
export interface HookOut {
    json?: Record<string, any>;
    stdout?: string;
}
export interface ClaudeHostOptions {
    projectRoot: string;
    env?: Env;
}
export type HookInput = Record<string, any>;
/** pi message shape (the subset the CLM renderer reads). */
interface PiMessage {
    role: string;
    content: string | Array<{
        type: "text";
        text: string;
    }>;
    timestamp: number;
}
/**
 * Claude Code transcript JSONL -> pi messages (text only; tool traffic summarized).
 * Pure: the executable specification of the WASM op TRANSCRIPT_MESSAGES. The runtime stays on
 * this TypeScript path: measured 10 ms (V8) vs 48 ms (WASM, JSON marshalling) on a 1 MB transcript.
 */
export declare function readTranscriptText(raw: string, now: number): PiMessage[];
/** Read a Claude Code transcript file (missing/unreadable -> no messages). */
export declare function readTranscript(file: string | undefined): PiMessage[];
type Schema = Record<string, any>;
/**
 * MCP requires an object schema at the root; pi accepts discriminated unions (`anyOf` of
 * objects). Flatten such a union: properties merged (literal discriminators become an enum),
 * `required` = the fields every variant requires. The tool's own validation still applies.
 */
export declare function toMcpInputSchema(schema: Schema | undefined): Schema;
/** Text a pi `before_agent_start` handler hands back for the model (steering / system / message). */
export declare function contextFromResults(results: unknown[]): string[];
export declare const blockReason: (results: unknown[]) => string | undefined;
export declare function createClaudeHost(opts: ClaudeHostOptions): Promise<{
    listTools(): McpToolDef[];
    /** pi's per-tool prompt guidelines, delivered as MCP server instructions. */
    instructions(): string;
    callTool(name: string, args: Record<string, unknown>, o?: {
        signal?: AbortSignal;
        onUpdate?: (text: string) => void;
        toolCallId?: string;
    }): Promise<ToolCallResult>;
    /** Run a registered pi command (`/polyrepl ...`, `/clm ...`); returns what pi would notify. */
    runCommand(name: string, args: string): Promise<string>;
    /**
     * RF-CC-PANEL-01..05: the `/polyrepl` menu model (pi's own panel model); with a row id,
     * applies that row first. Lazy import: the panel module pulls the CLM/i18n graph.
     */
    panel(rowId?: string, delta?: number): Promise<import("../tools/polyrepl-panel.js").PolyreplPanelModel>;
    handleHook(event: string, input: HookInput): Promise<HookOut>;
    shutdown(): Promise<void>;
    shim: {
        api: {
            registerTool(tool: import("./pi-shim.js").ShimTool): void;
            registerCommand(name: string, cmd: import("./pi-shim.js").ShimCommand): void;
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
        tools: Map<string, import("./pi-shim.js").ShimTool>;
        commands: Map<string, import("./pi-shim.js").ShimCommand>;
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
            notices: Notice[];
        }>;
        takeNotices(sessionId?: string): Notice[];
        waitForWake(timeoutMs: number): Promise<string | null>;
        takeQueued(sessionId?: string): import("./pi-shim.js").QueuedMessage[];
        hasHandlers: (event: string) => boolean;
    };
}>;
export type ClaudeHost = Awaited<ReturnType<typeof createClaudeHost>>;
export {};
