// RF-WASM-01 — typed operations over the WASM core.
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
//
// Each function returns `null` when the core is unavailable, which tells the
// caller to use the TypeScript implementation. The TypeScript implementation
// stays the ORACLE (it is what the golden corpus was captured from) and the
// FALLBACK (RF-WASM-06): the extension behaves identically with or without
// the binary.

import { CORE_OP, type DecodedSentinel } from "./abi.js";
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
