export type BuiltinGuardFn = (projectRoot?: string) => void;
/** Register the guard (called once by src/index.ts at extension load). */
export declare function setBuiltinGuard(fn: BuiltinGuardFn): void;
/** Read the registered guard (tests / backwards compatibility). */
export declare function getBuiltinGuard(): BuiltinGuardFn | null;
/**
 * Run the guard for a project root. No-op before registration. The root is
 * threaded through so the persisted `__polyrepl_tool_active__` / family
 * preferences are read from the SAME directory the command wrote, even when
 * `process.cwd()` differs from the session cwd.
 */
export declare function runBuiltinGuard(projectRoot?: string): void;
/** A registered tool as the host reports it. */
export interface ToolRegistryApi {
    getAllTools(): Array<{
        name: string;
        sourceInfo?: {
            source?: string;
        };
    }>;
    getActiveTools(): string[];
    setActiveTools(names: string[]): void;
}
/** Register the host registry (called once by src/index.ts at extension load). */
export declare function setToolRegistryApi(api: ToolRegistryApi | null): void;
/** Read the registered host registry (null before injection). */
export declare function getToolRegistryApi(): ToolRegistryApi | null;
