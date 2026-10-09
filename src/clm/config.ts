// src/clm/config.ts
// Feature flag for the CLM. Default ON (user instruction 2026-10 supersedes
// D5 'default OFF'); opt-out via POLYREPL_CLM=off. Fail-safe: unknown values fall back to on.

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

/** True when CLM should be active (on OR debug). Default OFF (D5). */
export function isClmEnabled(envValue?: string): boolean {
  const m = parseClmMode(envValue);
  return m === 'on' || m === 'debug';
}

/** True when CLM is in debug mode (verbose logging). */
export function isClmDebug(envValue?: string): boolean {
  return parseClmMode(envValue) === 'debug';
}