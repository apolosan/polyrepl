// src/clm/turn-baseline.ts
// RF-19: TurnBaseline — captured per turn (turn_start hook) and helpers to group
// messages by turn-boundary (turn = user..user round-trip).

import type { ContextDocumentSnapshot, LiveContextMessage } from './types.js';
import { renderContextDocument } from './context-document.js';

export interface TurnBaseline {
  readonly sessionId: string;
  readonly revision: number;
  readonly rawMessages: LiveContextMessage[];
  readonly snapshot: ContextDocumentSnapshot;
}

/**
 * Capture a fresh TurnBaseline from the current message stream. The snapshot is
 * rendered through `renderContextDocument` (with a per-turn documentSeed so block ids
 * stay stable across re-renders within the same turn).
 */
export function newTurnBaseline(
  rawMessages: LiveContextMessage[],
  opts: { sessionId: string; revision: number },
): TurnBaseline {
  return {
    sessionId: opts.sessionId,
    revision: opts.revision,
    rawMessages: [...rawMessages],
    snapshot: renderContextDocument(rawMessages, {
      revision: opts.revision,
      documentSeed: `turn:${opts.sessionId}:${opts.revision}`,
    }),
  };
}

export function groupByTurn(messages: LiveContextMessage[]): Map<string, LiveContextMessage[]> {
  const turns = new Map<string, LiveContextMessage[]>();
  if (messages.length === 0) return turns;
  let turnIndex = 0;
  let current: LiveContextMessage[] = [];
  for (const message of messages) {
    if (message.role === 'user' && current.length > 0) {
      turns.set(`turn-${turnIndex++}`, current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) turns.set(`turn-${turnIndex}`, current);
  return turns;
}

export function turnIdForIndex(messages: LiveContextMessage[], index: number): string {
  if (index < 0 || index >= messages.length) return '';
  const turns = groupByTurn(messages);
  let cursor = 0;
  for (let turnIndex = 0; turnIndex < 10_000; turnIndex++) {
    const turn = turns.get(`turn-${turnIndex}`);
    if (!turn) return '';
    if (index < cursor + turn.length) return `turn-${turnIndex}`;
    cursor += turn.length;
  }
  return '';
}
