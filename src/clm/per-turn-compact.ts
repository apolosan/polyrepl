// src/clm/per-turn-compact.ts
// RF-24, RF-34: per-turn auto-compact decision + execution.
// RF-24 fires when current turn blocks > MAX_BLOCKS_PER_TURN (default 20).
// RF-34 reuses overflow guard detection so manual and auto paths share the same threshold.
import type { ContextDocumentSnapshot, DocumentBlock, LiveContextMessage } from "./types.js";
import { groupByTurn } from "./turn-baseline.js";

/** RNF-CLM-01: turn with more than this many blocks triggers auto-compact. */
export const MAX_BLOCKS_PER_TURN = 20;

export interface CompactTurnOpts {
  clmEnabled: boolean;
}

export interface CompactedSnapshot extends ContextDocumentSnapshot {
  /** RF-24, RF-34: true when the compacted result still has overflow (caller must continue monitoring). */
  pendingOverflow: boolean;
}

/**
 * RF-24: should the current snapshot be compacted?
 * Triggers when:
 *  - CLM is enabled
 *  - snapshot has at least one turn exceeding MAX_BLOCKS_PER_TURN
 */
export function shouldCompactTurn(
  snap: ContextDocumentSnapshot,
  opts: CompactTurnOpts,
): boolean {
  if (!opts.clmEnabled) return false;
  if (snap.blocks.length === 0) return false;
  return getPendingOverflow(snap);
}

/**
 * RF-34: detect overflow by checking each turn (user..user) for > MAX_BLOCKS_PER_TURN.
 * Reused by both auto (RF-24) and manual (Commit 3) compact paths.
 */
export function getPendingOverflow(snap: ContextDocumentSnapshot): boolean {
  if (snap.blocks.length === 0) return false;
  const turns = groupByTurn(snap.messages);
  for (const [, msgs] of turns) {
    if (msgs.length > MAX_BLOCKS_PER_TURN) return true;
  }
  return false;
}

/**
 * RF-24: compact the current turn by:
 *  - keeping the protected first block (index 0)
 *  - keeping the protected last block (last index)
 *  - dropping every other block in between
 *  - emitting pendingOverflow=true when overflow persists
 */
export function compactTurn(
  snap: ContextDocumentSnapshot,
  opts: CompactTurnOpts,
): CompactedSnapshot {
  if (!opts.clmEnabled) {
    return { ...snap, pendingOverflow: false };
  }
  if (snap.blocks.length === 0) {
    return { ...snap, pendingOverflow: false };
  }
  const blocks = snap.blocks;
  const first = blocks[0]!;
  const last = blocks[blocks.length - 1]!;
  const keepIds = new Set<string>([first.id]);
  if (first.id !== last.id) keepIds.add(last.id);
  const compactedBlocks: DocumentBlock[] = blocks.filter((b) => keepIds.has(b.id));
  const compactedMessages: LiveContextMessage[] = compactedBlocks.map((b) => b.source);
  return {
    version: 1,
    revision: snap.revision + 1,
    baselineDigest: snap.baselineDigest,
    documentId: `doc:compact:${snap.revision + 1}`,
    stableDocument: true,
    text: compactedBlocks.map((b) => b.body).join("\n"),
    messages: compactedMessages,
    blocks: compactedBlocks,
    pendingOverflow: getPendingOverflow(snap) || getPendingOverflow({
      ...snap,
      blocks: compactedBlocks,
      messages: compactedMessages,
    }),
  };
}
