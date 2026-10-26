// src/clm/config.ts
// Feature flag for the CLM. Default ON (user instruction 2026-10 supersedes
// D5 'default OFF'); opt-out via POLYREPL_CLM=off. Fail-safe: unknown values fall back to on.

import { currentClmProvider } from "./provider.js";

export const CLM_MODES = ['off', 'on', 'debug'] as const;
export type ClmMode = (typeof CLM_MODES)[number];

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

/** True when CLM is in debug mode (verbose logging) and polyrepl owns the domain. */
export function isClmDebug(envValue?: string): boolean {
  if (parseClmMode(envValue) !== 'debug') return false;
  return currentClmProvider().polyreplClmActive;
}