// RF-WASM-01 — the SYNCHRONOUS face of the WASM core.
//
// The ported core functions (`parseSentinelLine`, `stripReplNoise`,
// `buildEnvelope`, `byTokens`) are SYNCHRONOUS in TypeScript — they sit on
// the hot path of every turn and must not become async.
//
// The WASM core is loaded ASYNCHRONOUSLY (a WebAssembly.compile is a promise).
// The bridge is therefore:
//   * the core is WARMED once per session (fire-and-forget, at session start);
//   * the synchronous wrappers below use the loaded instance when it is there;
//   * when it is not there, they return `null` and the caller falls back to
//     the TypeScript implementation — which stays the executable SPECIFICATION
//     and the fallback (RF-WASM-06).
//
// The cost of the fallback check is a null check: no promise, no allocation.

import {
  CORE_OP,
  type DecodedChunk,
  type DecodedContext,
  type DecodedContextMatch,
  type DecodedSentinel,
} from "./abi.js";
import { coreIfLoaded } from "./core.js";

/** Test seam: force the TypeScript path (used by the golden corpus generator). */
let syncEnabled = true;

/** Enable or disable the synchronous core delegation — test seam. */
export function setSyncCoreEnabled(enabled: boolean): void {
  syncEnabled = enabled;
}

/** Report a core failure ONCE — a broken core must not spam the journal. */
let warned = false;
function reportCoreFailure(reason: unknown): void {
  if (warned) return;
  warned = true;
  console.warn("polyrepl: WASM core call failed; using the TypeScript implementation", reason);
}

/** Reset the failure latch — test seam. */
export function resetSyncCoreForTests(): void {
  syncEnabled = true;
  warned = false;
}

/** Parse one sentinel frame through the core. Returns `null` when unavailable. */
export function parseSentinelViaCoreSync(
  line: string,
  prefix: string,
): DecodedSentinel | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<DecodedSentinel>(CORE_OP.PARSE_SENTINEL, { line, prefix }, true);
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Strip REPL noise through the core. Returns `null` when unavailable. */
export function stripNoiseViaCoreSync(
  raw: string,
  opts: { firstRead: boolean; sentLine?: string },
): string | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ text: string }>(
      CORE_OP.STRIP_NOISE,
      {
        raw,
        firstRead: opts.firstRead,
        sentLine: opts.sentLine,
      },
      true,
    ).text;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Build the envelope through the core. Returns `null` when unavailable. */
export function buildEnvelopeViaCoreSync(input: unknown, locale: string): string | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ text: string }>(
      CORE_OP.BUILD_ENVELOPE,
      { ...(input as object), locale },
      true,
    ).text;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Slice text into token chunks through the core. Returns `null` when unavailable. */
export function chunkByTokensViaCoreSync(text: string, nTokens: number): DecodedChunk[] | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ chunks: DecodedChunk[] }>(
      CORE_OP.CHUNK_BY_TOKENS,
      { text, nTokens },
      true,
    ).chunks;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Truncate output from the head through the core. Returns `null` when unavailable. */
export function truncateHeadViaCoreSync(
  content: string,
  options: { maxLines?: number; maxBytes?: number },
): Record<string, unknown> | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson(
      CORE_OP.TRUNCATE_HEAD,
      {
        content,
        maxLines: options.maxLines,
        maxBytes: options.maxBytes,
      },
      true,
    );
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Derive the mnemonic context key through the core. `null` when unavailable. */
export function suggestMnemonicKeyViaCoreSync(
  intent: string,
  prefix?: string,
  rf?: string,
): string | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ key: string }>(CORE_OP.CONTEXT_SUGGEST_KEY, { intent, prefix, rf }, true)
      .key;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Find a context entry by topic overlap. `null` when the core is
 *  unavailable OR when nothing overlaps — the caller then recomputes the
 *  answer with the TypeScript implementation, which is the oracle (RF-WASM-04). */
export function findContextByTopicViaCoreSync(
  entries: [string, Record<string, unknown>][],
  topic: string,
  options?: { minOverlap?: number; rfTag?: string },
): DecodedContextMatch | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<DecodedContextMatch | null>(
      CORE_OP.CONTEXT_FIND_BY_TOPIC,
      {
        entries,
        topic,
        minOverlap: options?.minOverlap,
        rfTag: options?.rfTag,
      },
      true,
    );
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Parse the context read-back output through the core. `null` when
 *  the core is unavailable; the caller then uses the TypeScript path. */
export function parseContextReadOutputViaCoreSync(output: string): DecodedContext | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ context: DecodedContext | null }>(
      CORE_OP.CONTEXT_PARSE_READ_OUTPUT,
      { output },
      true,
    ).context;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Build the deterministic narrative fallback body through the core. `null`
 *  when the core is unavailable; the caller then uses the TypeScript
 *  specification (RF-NARR-RES-06, fallback RF-WASM-06). */
export function narrativeFallbackViaCoreSync(
  kind: "reflection" | "situation",
  input: unknown,
): string | null {
  if (!syncEnabled) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    const result = core.callJson<{ text?: string }>(
      CORE_OP.NARRATIVE_FALLBACK,
      {
        ...(input as object),
        kind,
      },
      true,
    );
    return result?.text ?? null;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}

/** Render the `[REFLECTION]` action line through the core. `null` when unavailable, non-finite, or deferred (exponent form). */
export function formatActionLineViaCoreSync(input: {
  label: string;
  ok: boolean;
  inputBytes: number;
  outputBytes: number;
  durationMs: number;
}): string | null {
  if (!syncEnabled) return null;
  if (![input.inputBytes, input.outputBytes, input.durationMs].every(Number.isFinite)) return null;
  const core = coreIfLoaded();
  if (!core) return null;
  try {
    return core.callJson<{ text?: string }>(CORE_OP.ACTION_LINE, input)?.text ?? null;
  } catch (error) {
    reportCoreFailure(error);
    return null;
  }
}
