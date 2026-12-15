import type { BackendDiscovery, DiscoverOpts, InterpreterBackend } from "./backend.js";
export declare class SbclBackend implements InterpreterBackend {
    readonly language: "lisp";
    readonly ownsProtocol: true;
    discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
    spawnArgs(): string[];
    /** One physical line: `<nonce> b64:<base64 utf8>` — the SBCL bridge decodes it. */
    buildTurnChunk(code: string, nonce: string): string;
    /** The bridge `require`s helpers.lisp at boot; report it, do not redefine it. */
    helpersLoadChunk(): string;
    /** RF-93: the canonical cross-REPL map shared with Lua/Python/Julia. */
    snapshotFileName(): string;
    envLine(info: {
        version: string;
        bin: string;
        polyrepl: string;
    }): string;
    /** Diagnostics: the bridge this backend speaks to. */
    bridgePath(): string;
    /** Diagnostics: are the bridge and its helper library present? */
    bridgePresent(): boolean;
}
