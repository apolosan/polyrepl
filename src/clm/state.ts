// src/clm/state.ts
// Session entry helpers for the CLM (D6).
import type { LiveContextMessage } from './types.js';

export const LIVE_CONTEXT_STATE = 'live-context-state';

export interface LiveContextState {
  version: 1;
  enabled: boolean;
  revision: number;
  sourceDigest?: string;
  messages?: LiveContextMessage[];
}

export function initialLiveContextState(): LiveContextState {
  return { version: 1, enabled: true, revision: 0 };
}

export interface SessionEntryLike {
  type?: string;
  customType?: string;
  data?: unknown;
}

/** Extract the latest live-context-state entry from a session entries list. */
export function findLatestLiveContextState(entries: SessionEntryLike[]): LiveContextState | undefined {
  let latest: LiveContextState | undefined;
  for (const e of entries) {
    if (e?.customType === LIVE_CONTEXT_STATE && e.data && typeof e.data === 'object') {
      latest = e.data as LiveContextState;
    }
  }
  return latest;
}