/** Reserved key inside `.agent/polyrepl-state.json`. */
export declare const CLM_ACTIVE_KEY = "__polyrepl_clm_active__";
/** Same state file as the language hint / tool-active flag / learner flag. */
export declare const CLM_STATE_FILE = "polyrepl-state.json";
/** The three valid CLM modes. Default ON. */
export declare const CLM_MODES: readonly ["off", "on", "debug"];
export type ClmMode = (typeof CLM_MODES)[number];
/** Parse result for /polyrepl clm <verb>. */
export type ClmToggle = {
    kind: "clm";
    state: "on" | "off" | "debug" | "status" | "invalid";
} | {
    kind: "none";
};
/**
 * Pure router for the `clm` subdomain. Returns kind='clm' for any string starting
 * with 'clm' (case-insensitive) + valid verb; kind='none' otherwise (preserves
 * all other subdomains like lua/python/learning/...).
 */
export declare function parseClmToggle(raw: string | undefined): ClmToggle;
/**
 * Persist the flag, preserving every other key (RF-634). Errors visible.
 * Uses atomic write (tmp + rename) to avoid corrupting the state file on crash.
 */
export declare function rememberClmActive(state: ClmMode, projectRoot?: string): void;
/** Read the raw persisted flag. `undefined` means no valid preference. */
export declare function readClmFlagRaw(projectRoot?: string, legacyRoot?: string): ClmMode | undefined;
/** Read the effective flag. Absence is the documented default (ON). */
export declare function recallClmActive(projectRoot?: string): ClmMode;
