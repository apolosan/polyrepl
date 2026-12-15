import type { BackendDiscovery, DiscoverOpts, InterpreterBackend } from "./backend.js";
export declare class JuliaBackend implements InterpreterBackend {
    readonly language: "julia";
    readonly ownsProtocol: true;
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    spawnArgs(): string[];
    /**
     * One physical line: `<nonce> b64:<base64 utf8>`. Base64 is what keeps a
     * multi-line script on ONE line while a payload can never contain `>`.
     */
    buildTurnChunk(code: string, nonce: string): string;
    /**
     * The bridge loads `helpers.jl` at boot. Injecting the source again would
     * redefine every helper (and warn); the host-side chunk is a report instead.
     */
    helpersLoadChunk(): string;
    /** RF-93: the canonical cross-REPL map — the same file Lua/Python/SBCL use. */
    snapshotFileName(): string;
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
    }): string;
    /** Diagnostics: the bridge this backend speaks to. */
    bridgePath(): string;
    /** Diagnostics: is the bridge present in this install? */
    bridgePresent(): boolean;
}
