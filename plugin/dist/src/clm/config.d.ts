import { type ClmMode } from "./clm-flag.js";
export { CLM_MODES } from "./clm-flag.js";
export type { ClmMode } from "./clm-flag.js";
/** Parse POLYREPL_CLM env var into a ClmMode. Case-insensitive. Unknown -> 'off'. */
export declare function parseClmMode(envValue?: string): ClmMode;
/**
 * True when polyrepl's own CLM should run.
 *
 * RF-CLMP-01..15: the single owner of the CLM domain is resolved by
 * `src/clm/provider.ts` — when the external `pi-clm` extension is active,
 * polyrepl yields the whole subsystem (registering its `live_context*` tools
 * makes the pi loader report a fatal conflict and the CLI exits 1).
 * The legacy `POLYREPL_CLM=off` env opt-out still applies.
 */
export declare function isClmEnabled(envValue?: string): boolean;
/**
 * RF-CLM-DEBUG-05: an explicit env value wins; otherwise the persisted
 * `/polyrepl clm debug` mode is used. Debug logging still requires ownership.
 */
export declare function isClmDebug(envValue?: string, projectRoot?: string): boolean;
