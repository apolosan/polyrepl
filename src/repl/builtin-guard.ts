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

// Host tool-registry seam for LAZY dispatch-time activation: pi 1.5.0 exposes no
// ctx.getAllTools, so the registry is reachable only through the extension API, which
// src/index.ts injects once at load. Kept here — the repo's single dependency-free
// seam — so tests that import this module compile without pulling in the host runtime.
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
