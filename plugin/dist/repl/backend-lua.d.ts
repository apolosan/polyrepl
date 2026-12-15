import type { BackendDiscovery, DiscoverOpts, DumpOpts, GlobalsInput, InterpreterBackend, RestoreOpts, SpawnCtx } from "./backend.js";
export declare class LuaBackend implements InterpreterBackend {
    readonly language: "lua";
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    spawnArgs(_discovery?: BackendDiscovery, _ctx?: SpawnCtx): string[];
    preamble(): string;
    buildGlobalsChunk(opts: GlobalsInput): string;
    helpersLoadChunk(helpersSource: string): string;
    snapshotFileName(): string;
    restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string;
    /** RF-XLANG-05: before each turn the shared map's keys overwrite local copies (latest committed value). */
    sharedRefreshSnippet(jsonPath: string): string;
    dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string;
    buildTurnChunk(code: string, nonce: string): string;
    buildHostCallTurnChunk(script: string, nonce: string): string;
    buildHostResumeChunk(result: string, nonce: string): string;
    catalogSnippet(): string;
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
    }): string;
}
