import type { BackendDiscovery, DiscoverOpts, DumpOpts, GlobalsInput, InterpreterBackend, PreambleOpts, RestoreOpts, SpawnCtx } from "./backend.js";
export interface PythonProbeResult {
    bin: string;
    version: string;
    args: string[];
    mode: "override" | "uv" | "system" | "fake";
}
/**
 * RF-PY-UVDIRS-01..03: fix uv's cache and managed-python dirs from the environment the backend
 * loaded in (uv's own XDG defaults), unless the user set them. Every uv child (probe, kernel,
 * library install) inherits them, so a later HOME change cannot cold-start uv, which would
 * re-download the interpreter and re-resolve every pinned requirement on each probe.
 */
export declare function pinUvDirs(env: NodeJS.ProcessEnv): void;
export declare class PythonBackend implements InterpreterBackend {
    readonly language: "python";
    private spawnArgsCache;
    private lastMode;
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    spawnArgs(discovery?: BackendDiscovery, ctx?: SpawnCtx): string[];
    /** Python source executed in the kernel via the bridge at boot. */
    preamble(opts?: PreambleOpts): string;
    /**
     * RF-XLANG-03 (Python surface): merge canonical-map keys that appeared AFTER this kernel
     * booted. RF-XLANG-05: shared keys OVERWRITE local copies (the map holds the latest
     * committed value; turns are serialized). Mirrors the Lua dump
     * merge and the JS sharedRefreshSnippet; leaves runtime-only objects untouched.
     */
    sharedRefreshSnippet(jsonPath: string): string;
    buildGlobalsChunk(opts: GlobalsInput): string;
    helpersLoadChunk(_helpersSource: string): string;
    buildTurnChunk(code: string, nonce: string): string;
    buildHostCallTurnChunk(script: string, nonce: string): string;
    buildHostResumeChunk(result: string, nonce: string): string;
    snapshotFileName(): string;
    restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string;
    dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string;
    catalogSnippet(): string;
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
        kernel?: string;
        jc?: string;
        zmq?: string;
    }): string;
    /** M3b test hook (RF-86): ask the bridge to kill its kernel abruptly. */
    killKernelForTest(session: {
        pythonCmdLine(line: string): void;
        pythonKernelRestarted?: boolean;
    }): Promise<void>;
}
