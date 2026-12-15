export type InterpreterKind = "julia" | "sbcl";
/** Pure: the version token of an interpreter's `--version` output, or "?". */
export declare function parseInterpreterVersion(kind: InterpreterKind, output: string): string;
/** The version of `bin` (an interpreter of `kind`), probed once; "?" when unknown. */
export declare function interpreterVersion(kind: InterpreterKind, bin: string, run?: (bin: string) => string): string;
export declare function resetInterpreterVersionCacheForTests(): void;
