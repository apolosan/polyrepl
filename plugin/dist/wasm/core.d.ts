import type { CoreExports } from "./abi.js";
/** Resolve the first candidate that exists on disk. */
export declare function resolveCorePath(moduleUrl?: string): string | null;
/**
 * A loaded core instance.
 *
 * `call` is the single entry point: it writes the payload into the arena,
 * runs the op, and returns the result bytes.
 */
export declare class WasmCore {
    private readonly exports;
    private view;
    private readonly decoder;
    private readonly encoder;
    constructor(exports: CoreExports);
    /** The linear memory of the core. */
    get memory(): WebAssembly.Memory;
    /** A fresh view over the linear memory. */
    private freshView;
    /** Run `op` over `input` and return the raw result bytes. */
    call(op: number, input: Uint8Array): Uint8Array;
    /** Run `op` over a UTF-8 JSON payload and decode the JSON result. */
    callJson<T>(op: number, payload: unknown, rejectError?: boolean): T;
}
/**
 * Load the core. Returns `null` when the binary is absent or unloadable —
 * the caller MUST then use the TypeScript implementation (RF-WASM-06).
 */
export declare function loadCore(): Promise<WasmCore | null>;
/** True when the core binary is present on disk (cheap, synchronous). */
export declare function isCoreAvailable(): boolean;
/** The loaded instance, or `null` — for synchronous hot paths after a load. */
export declare function coreIfLoaded(): WasmCore | null;
/** Reset the loader state — test seam. */
export declare function resetCoreForTests(): void;
/**
 * Force the resolved core path — test seam.
 *
 * `null` simulates a missing artifact; a path to a corrupt file simulates a
 * broken package. Both must degrade to `null` instead of throwing.
 */
export declare function setCorePathOverride(path: string | null): void;
