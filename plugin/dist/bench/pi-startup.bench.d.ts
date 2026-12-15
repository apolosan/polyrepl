/** One measured pi invocation. */
export interface StartupRecord {
    /** Human label of the arm. */
    label: string;
    /** Wall-clock milliseconds for the whole pi process. */
    wallClockMs: number;
    /** Extension module-import cost reported by pi's own PI_TIMING output, or null when absent. */
    extensionImportMs: number | null;
}
/** The A/B comparison between the baseline arm and the with-extension arm. */
export interface StartupDelta {
    baselineMs: number;
    withExtensionMs: number;
    /** withExtensionMs - baselineMs (may be negative when the baseline run was slow). */
    deltaMs: number;
    extensionImportMs: number | null;
}
/**
 * Extract the module-import cost pi reports for `extensionPath`.
 *
 * pi prints one line per extension:
 *   `  /abs/path/dist/index.js module import: 1265ms`
 *
 * Returns null when the extension is not in the timings — an absent extension
 * is NOT a zero-cost extension.
 */
export declare function parseExtensionImportMs(stderr: string, extensionPath: string): number | null;
/**
 * Compare the baseline arm against the with-extension arm.
 *
 * The delta is NOT clamped: a negative value means the baseline run was
 * slower, which is information the reader must see.
 */
export declare function computeStartupDelta(baseline: StartupRecord, withExtension: StartupRecord): StartupDelta;
/** Locate the built extension entry point. */
export declare function resolveExtensionEntry(root?: string): string | null;
/** Run the A/B measurement and return the delta. */
export declare function runStartupBench(root?: string): StartupDelta;
