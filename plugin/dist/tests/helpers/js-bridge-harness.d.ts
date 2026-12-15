export declare const BRIDGE: string;
export interface JsTurnResult {
    nonce: string;
    kind: "OK" | "ERR";
    payload: string;
}
export interface JsHostRequest {
    nonce: string;
    kind: string;
    prompt: string;
}
export declare class JsBridge {
    private timeoutMs;
    private proc;
    private responses;
    private rawLines;
    private n;
    /** Cross-chunk line buffer: the boot frame is ~38 KB and pipes split it. */
    private lineBuffer;
    readonly requests: JsHostRequest[];
    private reply;
    constructor(timeoutMs?: number, env?: Record<string, string>);
    /** Emulate the polyrepl host answering a mid-turn request (RF-JSH-17). */
    onRequest(fn: (req: JsHostRequest) => string): void;
    private answer;
    boot(): Promise<void>;
    send(code: string): Promise<JsTurnResult>;
    /** Every line written to stdout that was NOT a well-formed sentinel frame. */
    protocolLeaks(): string[];
    kill(): void;
}
/** Boots a bridge, runs fn, always kills the process. */
export declare function withBridge<T>(fn: (bridge: JsBridge) => Promise<T>, env?: Record<string, string>): Promise<T>;
