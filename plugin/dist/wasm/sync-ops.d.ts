import { type DecodedChunk, type DecodedContext, type DecodedContextMatch, type DecodedSentinel } from "./abi.js";
/** Enable or disable the synchronous core delegation — test seam. */
export declare function setSyncCoreEnabled(enabled: boolean): void;
/** Reset the failure latch — test seam. */
export declare function resetSyncCoreForTests(): void;
/** Parse one sentinel frame through the core. Returns `null` when unavailable. */
export declare function parseSentinelViaCoreSync(line: string, prefix: string): DecodedSentinel | null;
/** Strip REPL noise through the core. Returns `null` when unavailable. */
export declare function stripNoiseViaCoreSync(raw: string, opts: {
    firstRead: boolean;
    sentLine?: string;
}): string | null;
/** Build the envelope through the core. Returns `null` when unavailable. */
export declare function buildEnvelopeViaCoreSync(input: unknown, locale: string): string | null;
/** Slice text into token chunks through the core. Returns `null` when unavailable. */
export declare function chunkByTokensViaCoreSync(text: string, nTokens: number): DecodedChunk[] | null;
/** Truncate output from the head through the core. Returns `null` when unavailable. */
export declare function truncateHeadViaCoreSync(content: string, options: {
    maxLines?: number;
    maxBytes?: number;
}): Record<string, unknown> | null;
/** Derive the mnemonic context key through the core. `null` when unavailable. */
export declare function suggestMnemonicKeyViaCoreSync(intent: string, prefix?: string, rf?: string): string | null;
/** Find a context entry by topic overlap. `null` when the core is
 *  unavailable OR when nothing overlaps — the caller then recomputes the
 *  answer with the TypeScript implementation, which is the oracle (RF-WASM-04). */
export declare function findContextByTopicViaCoreSync(entries: [string, Record<string, unknown>][], topic: string, options?: {
    minOverlap?: number;
    rfTag?: string;
}): DecodedContextMatch | null;
/** Parse the context read-back output through the core. `null` when
 *  the core is unavailable; the caller then uses the TypeScript path. */
export declare function parseContextReadOutputViaCoreSync(output: string): DecodedContext | null;
/** Build the deterministic narrative fallback body through the core. `null`
 *  when the core is unavailable; the caller then uses the TypeScript
 *  specification (RF-NARR-RES-06, fallback RF-WASM-06). */
export declare function narrativeFallbackViaCoreSync(kind: "reflection" | "situation", input: unknown): string | null;
/** Render the `[REFLECTION]` action line through the core. `null` when unavailable, non-finite, or deferred (exponent form). */
export declare function formatActionLineViaCoreSync(input: {
    label: string;
    ok: boolean;
    inputBytes: number;
    outputBytes: number;
    durationMs: number;
}): string | null;
