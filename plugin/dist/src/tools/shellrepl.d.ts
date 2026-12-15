import { Type } from "typebox";
import { shellHelpersDir, shellStatePath } from "../repl/shell-session-registry.js";
/** Tests: kill any live bash subprocess and clear the singleton map. */
export declare function resetShellSessionsForTests(): void;
/** RF-SEAM-06: shell session ownership lives in the repl layer (job lane access). */
export { shellStatePath, shellHelpersDir };
export declare const shellreplTool: {
    language: "shell";
    name: string;
    label: string;
    description: string;
    promptSnippet: string;
    promptGuidelines: string[];
    parameters: Type.TObject<{
        code: Type.TString;
        timeout_ms: Type.TOptional<Type.TInteger>;
    }>;
    execute(_toolCallId: string, params: import("./turn-pipeline.js").BackendTurnParams, signal?: AbortSignal, _onUpdate?: unknown, ctx?: import("./turn-pipeline.js").BackendTurnContext): Promise<import("@earendil-works/pi-agent-core").AgentToolResult<Record<string, unknown>>>;
    renderCall(args: {
        code?: string;
    }, _theme: import("@earendil-works/pi-coding-agent").Theme): import("@earendil-works/pi-tui").Component;
    renderResult(result: import("@earendil-works/pi-agent-core").AgentToolResult<Record<string, unknown>>, options: import("@earendil-works/pi-coding-agent").ToolRenderResultOptions | undefined, _theme: import("@earendil-works/pi-coding-agent").Theme): import("@earendil-works/pi-tui").Component;
};
