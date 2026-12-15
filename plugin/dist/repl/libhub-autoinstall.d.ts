export declare const LIBHUB_DIR_REL: string;
export declare const LIBHUB_OVERLAY_REL: string;
export declare const LIBHUB_READY_REL: string;
/** RF-1010: env var the command writes into the child it spawns — the only installation entry point. */
export declare const INSTALL_TOKEN_ENV = "PYREPL_LIBHUB_INSTALL_TOKEN";
/** Bounded excerpt kept from a failed child, so a message stays one line and token-cheap. */
export declare const ERROR_MAX = 400;
export interface InstallSummary {
    action: string;
    installed: string[];
    failed: string[];
    deferred: string[];
    already_present: string[];
    overlay_ready: boolean;
    message?: string;
}
export interface InstallDeps {
    spawnSync?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
    which?: (bin: string) => string | undefined;
    env?: NodeJS.ProcessEnv;
    version?: string;
}
export interface InstallDeps {
    spawnSync?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
    which?: (bin: string) => string | undefined;
    env?: NodeJS.ProcessEnv;
    version?: string;
    /** RF-1009: NDJSON progress event sink, called as the child streams (throttling is the caller's job). */
    onEvent?: (event: Record<string, unknown>) => void;
    /** Test seam: replace the streaming child (must expose stdout/on/kill). */
    spawnStream?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
}
export interface CommandResult {
    changed: boolean;
    message: string;
}
/** RF-905: absolute overlay path when — and only when — the install verified it. */
export declare function readLibhubOverlay(projectRoot: string): string | undefined;
/** RF-905: append `--with-requirements <overlay>` to a `uv run ...` argv; never mutates the input. */
export declare function withLibhubOverlay(args: string[], projectRoot: string): string[];
/** RF-901: the command that installs INTO the interpreter that owns the kernel. uv first, else python. */
export declare function installCommand(projectRoot: string, requirementsTxt: string, deps?: Pick<InstallDeps, "which">): {
    bin: string;
    args: string[];
};
/**
 * RF-901: run the installer and WAIT. Returns a summary; never throws, never detaches.
 */
export declare function runInstallSync(projectRoot: string, deps?: InstallDeps): InstallSummary;
/**
 * RF-1009: run the installer and WAIT, but stream its NDJSON progress so a TUI footer can render a live
 * bar. The command still resolves only when the child exits (the user waits), while `onEvent` fires per
 * step; the final JSON line is the same summary the synchronous path returns.
 */
export declare function runInstallStreaming(projectRoot: string, deps?: InstallDeps): Promise<InstallSummary>;
/**
 * RF-902/RF-903: `/polyrepl libraries install|status`. `install` blocks until the child finishes.
 */
export declare function handleLibrariesSubcommand(args: string[], deps: InstallDeps & {
    projectRoot: string;
}): Promise<CommandResult>;
/** RF-912: the one-line-per-library orientation the tool description carries every turn. */
export declare function libraryGuidanceLines(): string[];
