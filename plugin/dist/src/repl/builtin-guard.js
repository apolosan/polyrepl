let guard = null;
/** Register the guard (called once by src/index.ts at extension load). */
export function setBuiltinGuard(fn) {
    guard = fn;
}
/** Read the registered guard (tests / backwards compatibility). */
export function getBuiltinGuard() {
    return guard;
}
/**
 * Run the guard for a project root. No-op before registration. The root is
 * threaded through so the persisted `__polyrepl_tool_active__` / family
 * preferences are read from the SAME directory the command wrote, even when
 * `process.cwd()` differs from the session cwd.
 */
export function runBuiltinGuard(projectRoot) {
    guard?.(projectRoot);
}
let toolRegistry = null;
/** Register the host registry (called once by src/index.ts at extension load). */
export function setToolRegistryApi(api) {
    toolRegistry = api;
}
/** Read the registered host registry (null before injection). */
export function getToolRegistryApi() {
    return toolRegistry;
}
