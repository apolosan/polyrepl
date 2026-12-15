import { type PreScriptNarrative } from "../repl/learner-pipeline.js";
export declare const LUAREPL_VERSION: string;
export { setHelpersSectionVisible, consumeHelpersSection } from "../repl/helpers-gate.js";
/** Tests: clear singletons (kill any live subprocesses) between tmpdirs.
 *  Awaits the bounded termination of every tracked session (D39). */
export declare function resetSessionsForTests(): Promise<void>;
interface LuareplDetails {
    status?: "ok" | "error";
    returns?: string[];
    durationMs?: number;
    stateKeys?: string[];
    truncated?: boolean;
    fullPath?: string;
    /** Full envelope kept verbatim for the renderer — never truncated here. */
    envelope?: string;
}
declare const luaPipelineTool: {
    name: string;
    label: string;
    description: string;
    promptSnippet: string;
    promptGuidelines: string[];
    parameters: import("typebox").TObject<{
        code: import("typebox").TString;
        timeout_ms: import("typebox").TOptional<import("typebox").TInteger>;
    }>;
    execute(_toolCallId: string, params: import("./turn-pipeline.js").BackendTurnParams, signal?: AbortSignal, _onUpdate?: unknown, ctx?: import("./turn-pipeline.js").BackendTurnContext): Promise<import("@earendil-works/pi-agent-core").AgentToolResult<Record<string, unknown>>>;
    renderCall(args: {
        code?: string;
    }, _theme: import("@earendil-works/pi-coding-agent").Theme): import("@earendil-works/pi-tui").Component;
    renderResult(result: import("@earendil-works/pi-agent-core").AgentToolResult<Record<string, unknown>>, options: import("@earendil-works/pi-coding-agent").ToolRenderResultOptions | undefined, _theme: import("@earendil-works/pi-coding-agent").Theme): import("@earendil-works/pi-tui").Component;
};
/** The tool keeps its historical typed `execute` result (every caller reads `content[0].text` and `details`). */
export declare const luareplTool: Omit<typeof luaPipelineTool, "execute"> & {
    execute(toolCallId: string, params: {
        code: string;
        timeout_ms?: number;
        preNarrative?: PreScriptNarrative;
    }, signal?: AbortSignal, onUpdate?: unknown, ctx?: {
        cwd?: string;
        modelRegistry?: unknown;
        model?: unknown;
        sessionManager?: {
            getSessionId?: () => unknown;
        };
    }): Promise<{
        content: Array<{
            type: "text";
            text: string;
        }>;
        details: LuareplDetails;
    }>;
};
