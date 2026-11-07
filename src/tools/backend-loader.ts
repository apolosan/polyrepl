// RF-WASM-01 — Phase 1: lazy backend loading.
//
// The extension entry (`src/tools/polyrepl.ts`) used to statically import all
// six backend tools. Because each backend tool imports the whole REPL world
// (session, envelope, learning, CLM, MCP, RLM), importing the extension entry
// evaluated the ENTIRE module graph — 1,265 ms measured on the reference host
// (the largest single-extension import cost in the whole pi installation).
//
// This module breaks that hub. Each backend is loaded with a DYNAMIC import on
// first use and memoized afterwards. The extension entry becomes cheap to
// import; the backend cost is paid once, on the first turn that needs it.
//
// Design (design-patterns MCP consultation, 2026-11-07):
//   * Lazy Loading — the backend module is evaluated on first use.
//   * Gateway — this module is the single seam between the tool facade and the
//     backend implementations; the facade never imports a backend directly.
//   * Retry / Circuit-Breaker discipline — a FAILED load is never cached, so a
//     transient packaging problem does not permanently disable a backend.
//
// `PolyreplLanguage` is declared here AND in `src/tools/polyrepl.ts`. The
// duplication is deliberate: the entry module re-exports its own alias (the
// pre-existing source-contract suites pin the literal union there), and a
// type-only cycle between the two modules would be a runtime cycle once the
// entry starts importing this one. The two unions are structurally identical.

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
export const BACKEND_MODULE_BY_LANGUAGE: Record<PolyreplLanguage, BackendModuleRef> = {
  lua: { module: "./luarepl.js", exportName: "luareplTool" },
  python: { module: "./pyrepl.js", exportName: "pyreplTool" },
  js: { module: "./jsrepl.js", exportName: "jsreplTool" },
  julia: { module: "./juliaRepl.js", exportName: "juliaReplTool" },
  lisp: { module: "./sbclRepl.js", exportName: "sbclReplTool" },
  shell: { module: "./shellrepl.js", exportName: "shellreplTool" },
};

/** A function that produces a backend tool definition for a language. */
export type BackendLoaderFn = () => Promise<BackendToolDefinition>;

/**
 * The production loaders. Every entry is a DYNAMIC import: the backend module
 * is not evaluated until this function runs.
 */
const DYNAMIC_LOADERS: Record<PolyreplLanguage, BackendLoaderFn> = {
  lua: async () => (await import("./luarepl.js")).luareplTool as unknown as BackendToolDefinition,
  python: async () => (await import("./pyrepl.js")).pyreplTool as unknown as BackendToolDefinition,
  js: async () => (await import("./jsrepl.js")).jsreplTool as unknown as BackendToolDefinition,
  julia: async () => (await import("./juliaRepl.js")).juliaReplTool as unknown as BackendToolDefinition,
  lisp: async () => (await import("./sbclRepl.js")).sbclReplTool as unknown as BackendToolDefinition,
  shell: async () => (await import("./shellrepl.js")).shellreplTool as unknown as BackendToolDefinition,
};

/** Memoized in-flight/resolved loads, one per language. */
const cache = new Map<PolyreplLanguage, Promise<BackendToolDefinition>>();

/** Test seam: replaces the whole routing (used to assert the delegation path). */
let overrideLoader: ((language: PolyreplLanguage) => Promise<BackendToolDefinition>) | null = null;

/** Test seam: replaces individual dynamic loaders (used to assert memoization). */
let loaderOverrides: Partial<Record<PolyreplLanguage, BackendLoaderFn>> = {};

/**
 * Load the backend tool for `language`.
 *
 * - A resolved load is memoized: the backend module is evaluated once.
 * - Concurrent first calls share ONE in-flight promise: a parallel turn never
 *   evaluates the module twice.
 * - A REJECTED load is NOT cached: the next call retries (a transient packaging
 *   or filesystem error must not permanently disable a backend).
 */
export function loadBackendTool(language: PolyreplLanguage): Promise<BackendToolDefinition> {
  if (overrideLoader) return overrideLoader(language);

  const cached = cache.get(language);
  if (cached) return cached;

  const loader = loaderOverrides[language] ?? DYNAMIC_LOADERS[language];
  const pending = loader();
  cache.set(language, pending);

  // A failure must not poison the cache. The derived promise is intentionally
  // NOT awaited: it exists only to drop the cached entry, and the caller still
  // observes the original rejection through `pending`.
  pending.catch(() => {
    if (cache.get(language) === pending) cache.delete(language);
  });

  return pending;
}

/** Replace the whole routing — test seam. */
export function setBackendLoaderOverride(
  fn: ((language: PolyreplLanguage) => Promise<BackendToolDefinition>) | null,
): void {
  overrideLoader = fn;
  cache.clear();
}

/** Replace individual dynamic loaders — test seam. */
export function setBackendLoadersForTests(
  loaders: Partial<Record<PolyreplLanguage, BackendLoaderFn>>,
): void {
  loaderOverrides = loaders;
  cache.clear();
}

/** Reset every seam and the cache — test seam. */
export function resetBackendLoaderForTests(): void {
  overrideLoader = null;
  loaderOverrides = {};
  cache.clear();
}
