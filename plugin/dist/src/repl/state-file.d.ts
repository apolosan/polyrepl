export type StateFileStatus = "ok" | "missing" | "corrupt";
export interface StateFileRead {
    /** The persisted object, or `{}` when the file is missing or corrupt. */
    state: Record<string, unknown>;
    /** `corrupt` covers unparsable JSON AND valid JSON that is not an object (`[]`, `null`, `"x"`, `42`). */
    status: StateFileStatus;
}
/** RF-ASYNC-01: persisted async-mode intent; absent/invalid means OFF. Lives here so the language
 * switch can clear it without pulling the job lane into the static graph (RF-WASM-01). */
export declare const ASYNC_MODE_KEY = "__polyrepl_async__";
/** Read the shared state object. Corruption is reported and degrades to `{}`. */
export declare function readStateFile(projectRoot?: string): StateFileRead;
/**
 * Merge `patch` into the shared state file, preserving every sibling key.
 *
 * Contract (RF-SF-07): this NEVER throws. A corrupt body still receives the patch
 * (the write is visible and the new value is persisted), and an I/O failure is
 * reported through `console.warn` instead of breaking the caller's turn.
 */
export declare function writeStatePatch(projectRoot: string | undefined, patch: Record<string, unknown>, label: string): void;
/** RF-ASYNC-MENU: async-mode flag reader kept here so menus read it without loading the job runtime. */
export declare function recallAsyncMode(projectRoot?: string): boolean;
