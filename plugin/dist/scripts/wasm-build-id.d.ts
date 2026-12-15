/** Digest of everything that determines the artifact: crate sources + corpus. */
export declare const SOURCE_INPUTS: readonly [string, string, string];
export declare const ARTIFACT_PATH: string;
export declare const BUILD_ID_PATH: string;
/** sha256 of a list of files, ordered by path so the digest is stable. */
export declare function digestFiles(paths: string[]): string;
/** The digest inputs expanded (directories flattened). */
export declare function sourceFiles(): string[];
export interface WasmBuildId {
    sources: string;
    artifact: string;
    bytes: number;
}
/** Compute the identity of the current tree + the current artifact. */
export declare function computeBuildId(): WasmBuildId;
/** Read the recorded identity, or `null` when the file is absent/unparsable. */
export declare function readBuildId(): WasmBuildId | null;
/** Write the identity next to the artifact (called by `bun run build:wasm`). */
export declare function writeBuildId(): WasmBuildId;
