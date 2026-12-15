/** The six REPL backends polyrepl can route to. */
export type PolyreplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/**
 * The subset of a backend tool definition this seam needs. The real backend
 * tools are richer (description, parameters, renderResult); the seam only
 * depends on `execute`.
 */
export interface BackendToolDefinition {
    name?: string;
    execute: (...args: never[]) => Promise<unknown>;
    [key: string]: unknown;
}
/** Where a backend lives — the module path and the exported symbol. */
export interface BackendModuleRef {
    /** Module specifier, relative to `src/tools/`. */
    module: string;
    /** Exported symbol holding the tool definition. */
    exportName: string;
}
/** The routing table: one backend module per language. */
export declare const BACKEND_MODULE_BY_LANGUAGE: Record<PolyreplLanguage, BackendModuleRef>;
/** A function that produces a backend tool definition for a language. */
export type BackendLoaderFn = () => Promise<BackendToolDefinition>;
/**
 * Load the backend tool for `language`.
 *
 * - A resolved load is memoized: the backend module is evaluated once.
 * - Concurrent first calls share ONE in-flight promise: a parallel turn never
 *   evaluates the module twice.
 * - A REJECTED load is NOT cached: the next call retries (a transient packaging
 *   or filesystem error must not permanently disable a backend).
 */
export declare function loadBackendTool(language: PolyreplLanguage): Promise<BackendToolDefinition>;
/** Replace the whole routing — test seam. */
export declare function setBackendLoaderOverride(fn: ((language: PolyreplLanguage) => Promise<BackendToolDefinition>) | null): void;
/** Replace individual dynamic loaders — test seam. */
export declare function setBackendLoadersForTests(loaders: Partial<Record<PolyreplLanguage, BackendLoaderFn>>): void;
/** Reset every seam and the cache — test seam. */
export declare function resetBackendLoaderForTests(): void;
