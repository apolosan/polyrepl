import { type DecodedSentinel } from "./abi.js";
/**
 * RF-NARR-RES-06: the deterministic narrative fallback from the WASM core.
 * Returns null when the core is unavailable so the caller uses the TypeScript spec.
 */
export declare function narrativeFallbackViaCore(input: unknown): Promise<string | null>;
/** Parse one REPL sentinel frame. Returns `null` when the core is unavailable. */
export declare function parseSentinelViaCore(line: string, prefix?: string): Promise<DecodedSentinel | null>;
