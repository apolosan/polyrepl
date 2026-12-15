export declare const MAX_FRAME_BYTES: number;
export type FrameKind = "mcp_servers" | "mcp_tools" | "mcp_call";
/** RF-CONF-10: the turn budget travels with the request so the broker can enforce it. */
export interface FrameTurn {
    id: string;
    dir: string;
}
export interface FrameRequest {
    id: number;
    token: string;
    kind: FrameKind;
    server?: string;
    tool?: string;
    args?: Record<string, unknown>;
    turn?: FrameTurn;
}
export interface FrameResponse {
    id: number;
    ok: boolean;
    result?: unknown;
    error?: string;
    error_class?: string;
}
export type FrameCodecErrorCode = "oversize" | "malformed";
export declare class FrameCodecError extends Error {
    readonly code: FrameCodecErrorCode;
    constructor(code: FrameCodecErrorCode, message: string);
}
/** Serialize one frame. Throws `oversize` instead of emitting an unusable line. */
export declare function encodeFrame(value: unknown, maxBytes?: number): string;
export declare function encodeResponse(response: FrameResponse): string;
export type ParsedRequest = {
    ok: true;
    request: FrameRequest;
} | {
    ok: false;
    error: string;
};
/** RF-CONF-08b: validate a decoded frame before it reaches the manager. */
export declare function parseRequest(value: unknown): ParsedRequest;
export interface DecodeError {
    code: FrameCodecErrorCode;
    message: string;
}
export interface DecodeOutcome {
    frames: unknown[];
    errors: DecodeError[];
}
/**
 * Stateful line splitter. `push` accepts any chunking (a frame may arrive byte by byte or
 * three frames at once) and never throws: protocol problems come back as `errors` so the
 * server can answer the client instead of dropping the connection silently.
 */
export declare class NdjsonDecoder {
    private buffer;
    private readonly maxBytes;
    constructor(maxBytes?: number);
    get pendingBytes(): number;
    reset(): void;
    push(chunk: string): DecodeOutcome;
}
