/** ASCII, printed by callers when detached work is skipped because the runtime is missing. */
export declare const SPAWN_DEGRADED_NOTICE = "polyrepl: python runtime dir not found (dist/python or src/python); detached work skipped";
/** Root of the installed extension (`dist/` in production, repo root in dev). */
export declare function resolveExtensionRoot(): string;
/** Project root the tool operates on: the caller's cwd when given, the process cwd otherwise. */
export declare function resolveProjectRoot(cwd?: string): string;
/** `dist/python` when it carries the learning runtime, else `src/python`, else "" (degraded). */
export declare function resolveRuntimeDir(extensionRoot?: string): string;
/** Explicit interpreter override; `undefined` keeps the spawner's default (`python3`). */
export declare function resolvePythonBin(env?: NodeJS.ProcessEnv): string | undefined;
/**
 * RF-SH-002 / SHREPL_PLAN: explicit bash interpreter override for the SHELL REPL.
 * Returns the absolute path passed via SHREPL_BASH, or `undefined` so the bridge
 * can fall back to its PATH-aware candidate chain (bash5.1 -> bash5 -> bash).
 */
export interface SpawnContext {
    projectRoot: string;
    extensionRoot: string;
    runtimeDir: string;
    pythonBin: string | undefined;
    degraded: boolean;
    notice: string;
}
/**
 * The single object the tool AND the hooks consume. `degraded` is the caller's contract: when true,
 * spawned work MUST be skipped and `notice` surfaced — silence is the failure mode this module exists
 * to prevent.
 */
export declare function describeSpawnContext(opts?: {
    cwd?: string;
    extensionRoot?: string;
    env?: NodeJS.ProcessEnv;
}): SpawnContext;
