// RF-WASM-01 — the C-ABI surface of the WASM core.
//
// The core is a `wasm32-unknown-unknown` module: it imports NOTHING from the
// host, so it is instantiated with a plain `WebAssembly.instantiate(bytes, {})`
// — no WASI shim, no `wasmtime`, no `node:wasi` flag, no native dependency.
// The extension keeps its "no runtime dependencies" property (RF-WASM-03).
//
// The ABI is deliberately tiny and stable:
//
//   poly_reset()                                  reclaim the arena
//   poly_alloc(len) -> ptr                       reserve input bytes
//   poly_run(op, ptr, len) -> ptr                 run an op
//   poly_out_len() -> len                         length of the result
//   poly_out_ptr() -> ptr                         pointer to the result
//
// Strings never cross as JS values: they cross as UTF-8 bytes addressed by
// (pointer, length). The host writes the payload into the arena, runs the op,
// and reads the result back from linear memory.

/** The operation identifiers understood by the core. */
export const CORE_OP = {
  /** Echo the input bytes back — the ABI smoke test. */
  ECHO: 1,
  /** Parse a JSON object; report its member count and the sum of its integers. */
  JSON_SUM: 2,
  /** Parse one REPL sentinel frame (`protocol.ts::parseSentinelLine`). */
  PARSE_SENTINEL: 10,
  /** Strip REPL noise from a raw stream (`protocol.ts::stripReplNoise`). */
  STRIP_NOISE: 11,
  /** Build the per-turn envelope (`envelope.ts::buildEnvelope`). */
  BUILD_ENVELOPE: 20,
  /** Slice text into fixed-size token chunks (`chunking.ts::byTokens`). */
  CHUNK_BY_TOKENS: 30,
  /** Truncate output from the head (pi's `truncateHead`). */
  TRUNCATE_HEAD: 40,
  /** Derive the mnemonic context key (`context-store.ts::suggestMnemonicKey`). */
  CONTEXT_SUGGEST_KEY: 50,
  /** Find a context entry by topic overlap (`context-store.ts::findContextByTopic`). */
  CONTEXT_FIND_BY_TOPIC: 51,
  /** Parse the context read-back output (`context.ts::parseContextReadOutput`). */
  CONTEXT_PARSE_READ_OUTPUT: 52,
  /** Build the deterministic narrative fallback body (`narrative-fallback.ts::buildReflectionFallback|buildSituationFallback`). */
  NARRATIVE_FALLBACK: 60,
  /** Render the `[REFLECTION]` action line (`action-line.ts::formatActionLine`). */
  ACTION_LINE: 70,
  /** Object-root MCP input schema from a pi tool schema (`claude/host.ts::toMcpInputSchema`). */
  MCP_INPUT_SCHEMA: 80,
  /** Claude Code transcript JSONL -> pi messages (`claude/host.ts::readTranscriptText`). */
  TRANSCRIPT_MESSAGES: 81,
  /** Render the CLM live-context document (`clm/context-document.ts::renderContextDocument`). */
  CLM_RENDER: 82,
  /** SHA-256 digest of the visible messages (`clm/projection.ts::digestMessages`). */
  CLM_DIGEST: 83,
} as const;

/** The exported functions of the core module. */
export interface CoreExports {
  memory: WebAssembly.Memory;
  poly_reset(): void;
  poly_alloc(len: number): number;
  poly_run(op: number, ptr: number, len: number): number;
  poly_out_len(): number;
  poly_out_ptr(): number;
}

/**
 * The decoded result of a sentinel parse — the mirror of the TypeScript
 * `Sentinel` union in `src/repl/protocol.ts`.
 */
export type DecodedSentinel =
  | { kind: "ok"; nonce: string; payload: string | null }
  | { kind: "err"; nonce: string; error: string }
  | { kind: "req"; nonce: string; payload: string }
  | { kind: null };

/** A chunk of a sliced text — the mirror of the TypeScript `Chunk`. */
export interface DecodedChunk {
  index: number;
  offset: number;
  text: string;
}

/** A context entry matched by topic overlap — the mirror of the TypeScript
 *  `findContextByTopic` result. */
export interface DecodedContextMatch {
  key: string;
  compact: Record<string, unknown>;
}

/** The rolling context read back from a REPL — the mirror of the TypeScript
 *  `PreviousContext`. */
export interface DecodedContext {
  general: string;
  turn: number;
}
