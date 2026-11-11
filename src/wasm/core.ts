// RF-WASM-01 — the loader for the WASM core.
//
// Design notes (design-patterns MCP consultation, 2026-11-07):
//   * Gateway — this module is the single seam between the TypeScript host and
//     the WebAssembly core. No other module touches `WebAssembly` directly.
//   * Lazy Loading — the binary is compiled on FIRST USE, not at module load,
//     so importing the extension never pays for it.
//   * Null Object — when the binary is absent (a checkout without the Rust
//     toolchain, a partial package install), the loader returns `null` and
//     the caller falls back to the TypeScript implementation. The extension
//     NEVER breaks because of a missing artifact (RF-WASM-06).
//
// The arena is bump-allocated and reset per call; the core never keeps a
// pointer across calls. After `memory.grow` the previous `ArrayBuffer` is
// DETACHED, so the memory view is re-created whenever it is stale.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CoreExports } from "./abi.js";

/**
 * Where the compiled core may live, relative to this module.
 *
 * - `../polyrepl_core.wasm` — the production layout (`dist/wasm/` -> `dist/`).
 * - `../../assets/polyrepl_core.wasm` — the development layout
 *   (`src/wasm/` -> `<root>/assets/`), which is the committed artifact.
 */
const CANDIDATE_PATHS = [
  "../polyrepl_core.wasm",
  "../../assets/polyrepl_core.wasm",
  "../../dist/polyrepl_core.wasm",
];

/** Resolve the first candidate that exists on disk. */
export function resolveCorePath(moduleUrl: string = import.meta.url): string | null {
  if (pathOverride !== undefined) return pathOverride;
  for (const candidate of CANDIDATE_PATHS) {
    try {
      const resolved = fileURLToPath(new URL(candidate, moduleUrl));
      if (existsSync(resolved)) return resolved;
    } catch {
      // A malformed candidate must not abort the search.
    }
  }
  return null;
}

/**
 * A loaded core instance.
 *
 * `call` is the single entry point: it writes the payload into the arena,
 * runs the op, and returns the result bytes.
 */
export class WasmCore {
  private view: Uint8Array | null = null;
  private readonly decoder = new TextDecoder();
  private readonly encoder = new TextEncoder();

  constructor(private readonly exports: CoreExports) {}

  /** The linear memory of the core. */
  get memory(): WebAssembly.Memory {
    return this.exports.memory;
  }

  /** A fresh view over the linear memory. */
  private freshView(): Uint8Array {
    const current = this.view;
    // A detached buffer reports byteLength 0 — the memory grew and the old
    // view is stale.
    if (current && current.byteLength > 0) return current;
    const created = new Uint8Array(this.exports.memory.buffer);
    this.view = created;
    return created;
  }

  /** Run `op` over `input` and return the raw result bytes. */
  call(op: number, input: Uint8Array): Uint8Array {
    this.exports.poly_reset();
    const ptr = this.exports.poly_alloc(input.length);
    if (input.length > 0) {
      this.freshView().set(input, ptr);
    }
    const outPtr = this.exports.poly_run(op, ptr, input.length);
    const outLen = this.exports.poly_out_len();
    const view = this.freshView();
    // Copy out: the core reuses its output buffer on the next call.
    return view.slice(outPtr, outPtr + outLen);
  }

  /** Run `op` over a UTF-8 JSON payload and decode the JSON result. */
  callJson<T>(op: number, payload: unknown, rejectError = false): T {
    const request = this.encoder.encode(JSON.stringify(payload ?? null));
    const raw = this.call(op, request);
    const text = this.decoder.decode(raw);
    const parsed: unknown = JSON.parse(text);
    // Every op is total: invalid input yields `{"error": ...}` instead of a trap.
    // Callers that expect a typed document opt in, so a cast can never hand
    // `undefined` fields upward (e.g. a silent empty [OUTPUT]).
    // RF-WASM-11: the failure envelope is EXACTLY one `error` key (lib.rs
    // `error_document`); a typed document may carry its own `error` field (a
    // decoded ERR sentinel) and is a SUCCESS.
    if (
      rejectError &&
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Object.keys(parsed).length === 1 &&
      typeof (parsed as { error?: unknown }).error === "string"
    ) {
      throw new Error(`WASM core op ${op} failed: ${String((parsed as { error: string }).error)}`);
    }
    return parsed as T;
  }
}

/** Compiled modules, keyed by resolved path — the compile is done once. */
const compiled = new Map<string, Promise<WebAssembly.Module>>();

/** The loaded instance — the core is a pure function surface, so ONE instance serves every caller. */
let instance: WasmCore | null = null;
/** The promise of the in-flight load, so concurrent callers share one load. */
let loading: Promise<WasmCore | null> | null = null;
/** Test seam: forces the resolved path (or its absence). */
let pathOverride: string | null | undefined = undefined;

/** Compile the module at `path` (cached). */
function compileModule(path: string): Promise<WebAssembly.Module> {
  const cached = compiled.get(path);
  if (cached) return cached;
  const pending = WebAssembly.compile(readFileSync(path)).catch((error) => {
    compiled.delete(path);
    throw error;
  });
  compiled.set(path, pending);
  return pending;
}

/**
 * Load the core. Returns `null` when the binary is absent or unloadable —
 * the caller MUST then use the TypeScript implementation (RF-WASM-06).
 */
export async function loadCore(): Promise<WasmCore | null> {
  if (instance) return instance;
  if (loading) return loading;

  loading = (async () => {
    const path = resolveCorePath();
    if (!path) return null;
    try {
      const module = await compileModule(path);
      // The core imports NOTHING: an empty import object is the contract.
      const created = new WebAssembly.Instance(module, {});
      instance = new WasmCore(created.exports as unknown as CoreExports);
      return instance;
    } catch {
      // A broken or truncated binary degrades to the TypeScript path.
      return null;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

/** True when the core binary is present on disk (cheap, synchronous). */
export function isCoreAvailable(): boolean {
  return resolveCorePath() !== null;
}

/** The loaded instance, or `null` — for synchronous hot paths after a load. */
export function coreIfLoaded(): WasmCore | null {
  return instance;
}

/** Reset the loader state — test seam. */
export function resetCoreForTests(): void {
  instance = null;
  loading = null;
  compiled.clear();
  pathOverride = undefined;
}

/**
 * Force the resolved core path — test seam.
 *
 * `null` simulates a missing artifact; a path to a corrupt file simulates a
 * broken package. Both must degrade to `null` instead of throwing.
 */
export function setCorePathOverride(path: string | null): void {
  pathOverride = path;
  instance = null;
  loading = null;
  compiled.clear();
}
