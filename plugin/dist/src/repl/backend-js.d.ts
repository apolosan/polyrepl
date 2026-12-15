import type { BackendDiscovery, DiscoverOpts, DumpOpts, GlobalsInput, InterpreterBackend, RestoreOpts, SpawnCtx } from "./backend.js";
/** Default JSREPL sentinel prefix (mirrors LUAREPL). */
export declare const JSREPL_SENTINEL_PREFIX = "JSREPL";
/**
 * Discover node >= 18 binary. Honor POLYREPL_NODE override, then PATH probe.
 * Returns { bin, version, args } where args is the launcher shape for bridge.mjs.
 */
export declare function discoverJsInterpreter(opts?: DiscoverOpts): Promise<BackendDiscovery>;
export declare class JsBackend implements InterpreterBackend {
    readonly language: "js";
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    /**
     * Spawn args: jsrepl passes the bridge.mjs path as a positional arg.
     * The host (session) appends the bridge path itself; we return [] here
     * so the canonical Lua-style `["-i"]` shape is preserved by the bridge launcher.
     */
    spawnArgs(_discovery?: BackendDiscovery, _ctx?: SpawnCtx): string[];
    /** JS preamble loaded once at boot — globalThis.AGENT_STATE + helpers + dump fn. */
    preamble(): string;
    /** One physical chunk defining per-project runtime globals. */
    buildGlobalsChunk(opts: GlobalsInput): string;
    /** Wraps helpers source into a load-and-call chunk with a safe fence. */
    helpersLoadChunk(helpersSource: string): string;
    /** One physical line executing `code` with the turn nonce. */
    buildTurnChunk(code: string, nonce: string): string;
    buildHostCallTurnChunk(script: string, nonce: string): string;
    buildHostResumeChunk(result: string, nonce: string): string;
    /** Snapshot file name (one per backend; lua=lua, python=py, js=js). */
    snapshotFileName(): string;
    /** Snippet restoring AGENT_STATE from the snapshot path. */
    restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string;
    /** Serializer snippet persisting AGENT_STATE to the snapshot path. */
    dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string;
    /** Snippet producing the one-shot [HELPERS] catalog text (RET channel). */
    catalogSnippet(): string;
    /**
     * RF-XLANG-03: JSREPL is a pooled session, so keys another REPL wrote after
     * boot must be merged before each turn. RF-XLANG-05: the shared map is the
     * latest committed state (turns are serialized), so its keys OVERWRITE local
     * copies; runtime-only values absent from the map are untouched. Degrades silently on a missing/corrupt map. Single physical line
     * (block comments only), same constraint as restoreSnippet.
     */
    sharedRefreshSnippet(jsonPath: string): string;
    /** [ENV] line for this language. */
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
        kernel?: string;
        jc?: string;
        zmq?: string;
    }): string;
}
