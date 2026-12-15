import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
export type ToolId = "julia" | "sbcl";
export interface ToolchainTarget {
    id: ToolId;
    /** Pinned upstream version (the state + directory name use it). */
    version: string;
    url: string;
    archive: "tar.gz" | "tar.bz2";
    /** Directory name under the toolchain root after extraction. */
    dirName: string;
    /** Relative binary path inside the extracted/installed layout. */
    binRelPath: string;
    /** Whether the archive is installed through its own install.sh (SBCL). */
    installScript?: boolean;
}
export interface ProvisionStateEntry {
    path?: string;
    version?: string;
    strategy?: string;
    installed_at?: string;
    last_attempt_at?: string;
    last_error?: string;
}
export interface ProvisionState {
    version: 1;
    tools: Partial<Record<ToolId, ProvisionStateEntry>>;
}
export type ProvisionPhase = "check" | "manager" | "download" | "extract" | "install" | "ready" | "failed" | "skip";
export interface ProvisionProgress {
    tool: ToolId;
    phase: ProvisionPhase;
    message: string;
    /** 0..1 when the download reports a total size. */
    fraction?: number;
}
export type ToolStatus = "ready" | "installed" | "skipped" | "failed";
export interface ToolResult {
    tool: ToolId;
    status: ToolStatus;
    path?: string;
    version?: string;
    strategy?: string;
    reason?: string;
}
export interface ProvisionReport {
    root: string;
    results: ToolResult[];
    state: ProvisionState;
}
export interface ProvisionDeps {
    platform: NodeJS.Platform;
    arch: string;
    env: NodeJS.ProcessEnv;
    home: string;
    now: () => number;
    fs: {
        existsSync: typeof existsSync;
        mkdirSync: typeof mkdirSync;
        readFileSync: typeof readFileSync;
        writeFileSync: typeof writeFileSync;
        rmSync: typeof rmSync;
        renameSync: typeof renameSync;
        statSync: typeof statSync;
        readdirSync: typeof readdirSync;
    };
    /** Streams `url` into `dest`; must throw on HTTP/network failure. */
    fetchToFile: (url: string, dest: string, opts: {
        onProgress?: (fraction: number) => void;
        signal?: AbortSignal;
    }) => Promise<void>;
    run: (cmd: string, args: string[], opts?: {
        cwd?: string;
        env?: NodeJS.ProcessEnv;
        timeoutMs?: number;
    }) => Promise<{
        code: number;
        stdout: string;
        stderr: string;
    }>;
    which: (bin: string) => string | null;
}
/** Failed attempts are not retried for this long unless forced. */
export declare const RETRY_WINDOW_MS: number;
/** Opt-out switch for the BACKGROUND bootstrap (explicit install ignores it). */
export declare function isAutoProvisionDisabled(env?: NodeJS.ProcessEnv): boolean;
/** User-scoped toolchain root (XDG data dir, %LOCALAPPDATA% on Windows). */
export declare function toolchainRoot(env?: NodeJS.ProcessEnv, home?: string, platform?: NodeJS.Platform): string | null;
/** Pinned target per platform/arch; empty when no official build is known. */
export declare function resolveTargets(platform: NodeJS.Platform, arch: string, env?: NodeJS.ProcessEnv): ToolchainTarget[];
export declare function stateFilePath(root: string): string;
export declare function readProvisionState(root: string, deps?: ProvisionDeps): ProvisionState;
export declare function writeProvisionState(root: string, state: ProvisionState, deps?: ProvisionDeps): void;
/**
 * Apply the recorded binary paths to POLYREPL_JULIA / POLYREPL_SBCL.
 * Existing env values always win (a user override is authoritative).
 * Returns the tools whose env was actually set.
 */
export declare function applyProvisionedEnv(env?: NodeJS.ProcessEnv, deps?: ProvisionDeps): ToolId[];
/** True when the tool must be skipped because a recent failure is still cooling down. */
export declare function isThrottled(entry: ProvisionStateEntry | undefined, nowMs: number, windowMs?: number): boolean;
declare function defaultDeps(): ProvisionDeps;
export { defaultDeps as _defaultProvisionDeps };
export interface ProvisionOptions {
    tools?: ToolId[];
    /** Ignore the retry window (explicit user action). */
    force?: boolean;
    onProgress?: (event: ProvisionProgress) => void;
    signal?: AbortSignal;
}
/**
 * Provision the requested tools. NEVER throws: every outcome is a ToolResult.
 * The process-wide lock serializes concurrent sessions; the state file makes
 * the operation idempotent.
 */
export declare function provision(opts?: ProvisionOptions, deps?: ProvisionDeps): Promise<ProvisionReport>;
/**
 * RF-BIN-AUTO: fire-and-forget provisioning used by `session_start`. Applies
 * any previously recorded paths to the environment immediately, then (unless
 * opted out) provisions in the background. Never awaited by the caller.
 */
export declare function autoProvisionToolchains(opts?: {
    onNotice?: (message: string) => void;
}): void;
/** `/polyrepl binaries install|status` implementation. */
export declare function handleBinariesSubcommand(sub: string[], opts?: {
    onProgress?: (event: ProvisionProgress) => void;
    deps?: Partial<ProvisionDeps>;
    projectRoot?: string;
}): Promise<{
    ok: boolean;
    message: string;
}>;
