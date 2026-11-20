// src/clm/config.ts
// Feature flag for the CLM. Default ON (user instruction 2026-10 supersedes
// D5 'default OFF'); opt-out via POLYREPL_CLM=off. Fail-safe: unknown values fall back to on.

import { recallClmActive, type ClmMode } from "./clm-flag.js";
import { currentClmProvider } from "./provider.js";

// RF-CLM-STD-08: one definition of the CLM mode vocabulary.
export { CLM_MODES } from "./clm-flag.js";
export type { ClmMode } from "./clm-flag.js";

/** Parse POLYREPL_CLM env var into a ClmMode. Case-insensitive. Unknown -> 'off'. */
export function parseClmMode(envValue?: string): ClmMode {
  const raw = envValue ?? process.env.POLYREPL_CLM;
  if (typeof raw !== 'string') return 'on';
  const v = raw.trim().toLowerCase();
  if (v === '') return 'on';
  if (v === 'off') return 'off';   // explicit override (opt-out)
  if (v === 'on' || v === 'debug') return v;
  return 'on';
}

/**
 * True when polyrepl's own CLM should run.
 *
 * RF-CLMP-01..15: the single owner of the CLM domain is resolved by
 * `src/clm/provider.ts` — when the external `pi-clm` extension is active,
 * polyrepl yields the whole subsystem (registering its `live_context*` tools
 * makes the pi loader report a fatal conflict and the CLI exits 1).
 * The legacy `POLYREPL_CLM=off` env opt-out still applies.
 */
export function isClmEnabled(envValue?: string): boolean {
  if (parseClmMode(envValue) === 'off') return false;
  return currentClmProvider().polyreplClmActive;
}

/**
 * RF-CLM-DEBUG-05: an explicit env value wins; otherwise the persisted
 * `/polyrepl clm debug` mode is used. Debug logging still requires ownership.
 */
export function isClmDebug(envValue?: string, projectRoot?: string): boolean {
  const explicit = envValue ?? process.env.POLYREPL_CLM;
  const mode = typeof explicit === 'string' && explicit.trim() !== ''
    ? parseClmMode(explicit)
    : recallClmActive(projectRoot);
  return mode === 'debug' && currentClmProvider(projectRoot).polyreplClmActive;
}