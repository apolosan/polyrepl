// src/repl/builtin-guard.ts
//
// RF-12: the per-turn tool-activation guard injected by the extension entry
// point. Kept in a dependency-free module so EVERY backend tool can invoke it
// with its own projectRoot without importing `builtin-toggle.ts` (which would
// create a cycle through the consolidated `polyrepl` tool).
//
// Enforcement is idempotent and cheap: when the live active set already matches
// the persisted flags, the guard performs no `setActiveTools` call.
export type BuiltinGuardFn = (projectRoot?: string) => void;

let guard: BuiltinGuardFn | null = null;

/** Register the guard (called once by src/index.ts at extension load). */
export function setBuiltinGuard(fn: BuiltinGuardFn): void {
  guard = fn;
}

/** Read the registered guard (tests / backwards compatibility). */
export function getBuiltinGuard(): BuiltinGuardFn | null {
  return guard;
}

/**
 * Run the guard for a project root. No-op before registration. The root is
 * threaded through so the persisted `__polyrepl_tool_active__` / family
 * preferences are read from the SAME directory the command wrote, even when
 * `process.cwd()` differs from the session cwd.
 */
export function runBuiltinGuard(projectRoot?: string): void {
  guard?.(projectRoot);
}

// RF-ONLYTOOL-ANY-22/23: host tool-registry seam for lazy dispatch-time activation
// (JEV ruling, pane wM:p1B: activation is LAZY at dispatch time; pi 1.5.0 exposes no
// ctx.getAllTools, so the registry is reachable only through the extension API,
// injected once at extension load. Live-probe: `onlyTool: "read" is not exposed by
// this host`). Kept here — the repo's single dependency-free seam — so round 1 tests
// importing this module compile before the seam exists and fail on assertions.
/** A registered tool as the host reports it. */
export interface ToolRegistryApi {
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  getActiveTools(): string[];
  setActiveTools(names: string[]): void;
}

let toolRegistry: ToolRegistryApi | null = null;

/** Register the host registry (called once by src/index.ts at extension load). */
export function setToolRegistryApi(api: ToolRegistryApi | null): void {
  toolRegistry = api;
}

/** Read the registered host registry (null before injection). */
export function getToolRegistryApi(): ToolRegistryApi | null {
  return toolRegistry;
}
