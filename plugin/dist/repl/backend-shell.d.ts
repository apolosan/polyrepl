import type { BackendDiscovery, GlobalsInput, PreambleOpts, DiscoverOpts, InterpreterBackend } from "./backend.js";
export declare class ShellBackend implements InterpreterBackend {
    readonly language: "shell";
    /** P-01 monotonic nonce MARK_<turn>_<bash_pid> — collision-proof by construction. */
    nextNonce(turn: number, pid: number): string;
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    spawnArgs(_discovery?: BackendDiscovery, _ctx?: unknown): string[];
    preamble(opts?: PreambleOpts): string;
    buildGlobalsChunk(opts: GlobalsInput): string;
    helpersLoadChunk(helpersSource: string): string;
    buildTurnChunk(code: string, nonce: string): string;
    buildHostCallTurnChunk(script: string, nonce: string): string;
    buildHostResumeChunk(result: string, nonce: string): string;
    snapshotFileName(): string;
    restoreSnippet(snapshotPath: string, nonce: string): string;
    dumpSnippet(snapshotPath: string, nonce: string): string;
    catalogSnippet(): string;
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
    }): string;
    private _probeVersion;
}
