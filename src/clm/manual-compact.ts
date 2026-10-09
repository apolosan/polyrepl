// src/clm/manual-compact.ts
// RF-CLM-022, RF-CLM-025: /polyrepl clm compact (manual).
// Invoked by the user; unconditionally compacts the current snapshot
// when CLM is enabled. Reuses compactTurn from per-turn-compact (RF-CLM-034).
import type { ContextDocumentSnapshot } from "./types.js";
import { compactTurn } from "./per-turn-compact.js";

export interface ManualCompactOpts {
  clmEnabled: boolean;
}

export interface ManualCompactResult {
  ok: boolean;
  reason?: string;
  beforeBlocks: number;
  afterBlocks: number;
  snapshot?: ContextDocumentSnapshot & { pendingOverflow: boolean };
}

/**
 * RF-CLM-022: run a manual compact on the current snapshot.
 * Rejects (ok=false) when CLM is disabled or the snapshot is empty.
 * Otherwise applies compactTurn and reports before/after block counts.
 */
export function runManualCompact(
  snap: ContextDocumentSnapshot,
  opts: ManualCompactOpts,
): ManualCompactResult {
  if (!opts.clmEnabled) {
    return {
      ok: false,
      reason: "clm disabled",
      beforeBlocks: snap.blocks.length,
      afterBlocks: snap.blocks.length,
    };
  }
  if (snap.blocks.length === 0) {
    return {
      ok: false,
      reason: "no blocks to compact",
      beforeBlocks: 0,
      afterBlocks: 0,
    };
  }
  const out = compactTurn(snap, { clmEnabled: true });
  return {
    ok: true,
    beforeBlocks: snap.blocks.length,
    afterBlocks: out.blocks.length,
    snapshot: out,
  };
}
