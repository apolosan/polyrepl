export interface HostLlmQuery {
    llmQuery: (prompt: string, opts?: {
        signal?: AbortSignal;
        timeoutMs?: number;
    }) => Promise<string>;
}
export interface HostLlmCallOptions {
    /** Wall-clock anchor of the turn (the budget is aggregate per turn). */
    turnEntryMs: number;
    /** The turn's own cancellation signal. */
    signal?: AbortSignal;
    now?: () => number;
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
}
export declare function runHostLlmCall(rlm: HostLlmQuery, prompt: string, opts: HostLlmCallOptions): Promise<string>;
