/**
 * Encode an arbitrary script as a Lua string literal on a single physical line.
 * Escapes backslashes, quotes, line breaks and NUL.
 */
export declare function quoteLuaString(s: string): string;
export declare function buildTurnChunk(script: string, nonce: string): string;
/** First stage: create the coroutine holding the script and run its initial resume. */
export declare function buildHostCallTurnChunk(script: string, nonce: string): string;
/** Subsequent stages: resume with the result produced by the host. */
export declare function buildHostResumeChunk(result: string, nonce: string): string;
/** Encode an arbitrary string as a JS string literal on a single physical line.
 *  Escapes backslashes, quotes, line breaks, NUL. */
/** JSREPL turn chunk: single physical line, JSREPL-prefixed.
 * RF-794: the payload MUST be hex (bridge.mjs parseTurnLine decodes `[0-9a-f]*`);
 * a JS string literal here made every session-level turn "malformed". */
export declare function buildJsTurnChunk(script: string, nonce: string): string;
/** JSREPL host-call chunk: same shape (TLA/await pass-through is handled inside bridge.mjs). */
export declare function buildJsHostCallTurnChunk(script: string, nonce: string): string;
/** JSREPL host-resume chunk: same shape (echoes a result to a prior REQ). */
export declare function buildJsHostResumeChunk(result: string, nonce: string): string;
