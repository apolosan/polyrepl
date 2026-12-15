export declare const PREFIX = "pi-clm-polyrepl-";
export declare function safeSessionId(sessionId: string): string;
/**
 * RNF-CLM-TOKENS-MIRROR: resolve the physical on-disk path of the session's
 * live-context mirror WITHOUT performing any I/O. Pure path arithmetic — the
 * caller (status renderer / panel) can show the location even before the first
 * turn creates the file. Mirrors the layout written by `writeMirrorForSession`.
 */
export declare function mirrorPathForSession(opts: {
    sessionId: string;
    baseDir?: string;
}): string;
/**
 * Persist a CLM snapshot by logical session without taking a long-lived lease.
 * This is used by the host's context/turn hooks, which live outside a REPL
 * session object. The same lock key serializes these writes with MirrorStore
 * writes and cleanup, preventing stale temp files and delete/write races.
 */
export declare function writeMirrorForSession(opts: MirrorStoreOptions & {
    text: string;
}): Promise<void>;
export interface MirrorStoreOptions {
    /** Stable logical session identifier. Instances for the same ID share a lease. */
    sessionId: string;
    /** Parent directory for the mirror. Defaults to os.tmpdir(). */
    baseDir?: string;
}
/**
 * Persists LIVE_CONTEXT.md. Equal (baseDir, sessionId) pairs intentionally share
 * one directory, with an in-process lease count so one backend cannot delete
 * a mirror still held by another backend. Per-write temp names prevent races.
 */
export declare class MirrorStore {
    readonly directory: string;
    readonly filePath: string;
    private disposed;
    private readonly key;
    private constructor();
    static create(opts: MirrorStoreOptions): Promise<MirrorStore>;
    write(text: string): Promise<void>;
    read(): Promise<string | undefined>;
    cleanup(): Promise<void>;
}
