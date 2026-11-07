// RF-WASM-01 — typed operations over the WASM core.
//
// Each function returns `null` when the core is unavailable, which tells the
// caller to use the TypeScript implementation. The TypeScript implementation
// stays the ORACLE (it is what the golden corpus was captured from) and the
// FALLBACK (RF-WASM-06): the extension behaves identically with or without
// the binary.

import { CORE_OP, type DecodedChunk, type DecodedSentinel } from "./abi.js";
import { loadCore } from "./core.js";

/**
 * RF-NARR-RES-06: the deterministic narrative fallback from the WASM core.
 * Returns null when the core is unavailable so the caller uses the TypeScript spec.
 */
export async function narrativeFallbackViaCore(input: unknown): Promise<string | null> {
  const core = await loadCore();
  if (!core) return null;
  const result = core.callJson<{ text?: string }>(CORE_OP.NARRATIVE_FALLBACK, input);
  return result?.text ?? null;
}

/** Parse one REPL sentinel frame. Returns `null` when the core is unavailable. */
export async function parseSentinelViaCore(
  line: string,
  prefix = "LUAREPL",
): Promise<DecodedSentinel | null> {
  const core = await loadCore();
  if (!core) return null;
  const result = core.callJson<DecodedSentinel>(CORE_OP.PARSE_SENTINEL, { line, prefix });
  return result;
}

/** Strip REPL noise from a raw stream. Returns `null` when the core is unavailable. */
export async function stripNoiseViaCore(
  raw: string,
  opts: { firstRead: boolean; sentLine?: string },
): Promise<string | null> {
  const core = await loadCore();
  if (!core) return null;
  const result = core.callJson<{ text: string }>(CORE_OP.STRIP_NOISE, {
    raw,
    firstRead: opts.firstRead,
    sentLine: opts.sentLine,
  });
  return result.text;
}

/** Build the per-turn envelope. Returns `null` when the core is unavailable. */
export async function buildEnvelopeViaCore(input: unknown): Promise<string | null> {
  const core = await loadCore();
  if (!core) return null;
  const result = core.callJson<{ text: string }>(CORE_OP.BUILD_ENVELOPE, input);
  return result.text;
}

/** Slice text into token chunks. Returns `null` when the core is unavailable. */
export async function chunkByTokensViaCore(
  text: string,
  nTokens: number,
): Promise<DecodedChunk[] | null> {
  const core = await loadCore();
  if (!core) return null;
  const result = core.callJson<{ chunks: DecodedChunk[] }>(CORE_OP.CHUNK_BY_TOKENS, {
    text,
    nTokens,
  });
  return result.chunks;
}

/** Truncate output from the head through the core. `null` when unavailable. */
export async function truncateHeadViaCore(
  content: string,
  options: { maxLines?: number; maxBytes?: number },
): Promise<unknown | null> {
  const core = await loadCore();
  if (!core) return null;
  return core.callJson(CORE_OP.TRUNCATE_HEAD, {
    content,
    maxLines: options.maxLines,
    maxBytes: options.maxBytes,
  });
}
