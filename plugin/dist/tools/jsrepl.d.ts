/** RF-784: test isolation — kill all sessions. */
export declare function killAllJsReplForTests(): void;
export declare const jsreplTool: {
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
export default jsreplTool;
