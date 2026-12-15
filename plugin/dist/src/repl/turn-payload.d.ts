import type { TurnResult } from "./session.js";
/** A parsed tool call: the target name and its arguments. */
interface ToolCallSpec {
    tool: string;
    args: Record<string, unknown>;
}
/** A tool call that has already been executed by the host. */
export interface ToolTurn {
    /** Tool name as registered in the host. */
    tool: string;
    /** JSON text of the arguments (for the journal). */
    argsJson: string;
    /** pi-style rendering of the call — this is what `[INPUT]` shows. */
    inputText: string;
    /** The tool's text output — this is what `[OUTPUT]` shows. */
    outputText: string;
    /** Whether the host reported the tool call as failed. */
    isError: boolean;
    /** Wall-clock duration of the nested call. */
    durationMs: number;
}
type TurnPayload = {
    kind: "code";
    code: string;
} | {
    kind: "tool";
    tool: ToolTurn;
};
/**
 * Parse a tool call. Returns `null` for anything that is not a tool call — the MODE
 * decides the payload type (a script in tool-call payload mode is an error, never a tool call).
 */
export declare function parseToolCall(code: string): ToolCallSpec | null;
/**
 * Render a tool call the way pi renders a call: `name(arg=value, …)`. Long argument
 * lists fall back to a JSON body so the rendered call stays readable.
 */
export declare function renderToolCall(tool: string, args: unknown): string;
interface ToolTurnResultOptions {
    /**
     * RF-ANY-18b: render the failure text ONCE. The shell backend already does this
     * (it feeds the tool text as `output` and keeps `error` empty); the other five
     * backends went through this helper with `error === outputText`, so
     * `buildToolText` emitted `TEXT\n[DUMP][ERROR] TEXT` — the same text twice, plus
     * a misleading trailer. Opted in at the envelope build sites only, so the
     * default shape (both channels carrying the text) stays the pinned helper
     * contract of RF-1102e.
     */
    singleRender?: boolean;
}
/**
 * Adapt an executed tool call to the session's `TurnResult` union, so every consumer
 * downstream (truncation, journal, reflection, envelope) keeps working unchanged.
 */
export declare function toolTurnResult(turn: ToolTurn, opts?: ToolTurnResultOptions): TurnResult;
/**
 * Read the payload a backend received. The consolidated tool attaches the executed
 * tool call under `__toolTurn`; everything else is a code payload.
 */
export declare function readTurnPayload(params: unknown): TurnPayload;
export {};
