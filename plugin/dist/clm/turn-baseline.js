// src/clm/turn-baseline.ts
// RF-19: TurnBaseline — captured per turn (turn_start hook) and helpers to group
// messages by turn-boundary (turn = user..user round-trip).
import { renderContextDocument } from './context-document.js';
/**
 * Capture a fresh TurnBaseline from the current message stream. The snapshot is
 * rendered through `renderContextDocument` (with a per-turn documentSeed so block ids
 * stay stable across re-renders within the same turn).
 */
export function newTurnBaseline(rawMessages, opts) {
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
export function groupByTurn(messages) {
    const turns = new Map();
    if (messages.length === 0)
        return turns;
    let turnIndex = 0;
    let current = [];
    for (const message of messages) {
        if (message.role === 'user' && current.length > 0) {
            turns.set(`turn-${turnIndex++}`, current);
            current = [];
        }
        current.push(message);
    }
    if (current.length > 0)
        turns.set(`turn-${turnIndex}`, current);
    return turns;
}
export function turnIdForIndex(messages, index) {
    if (index < 0 || index >= messages.length)
        return '';
    const turns = groupByTurn(messages);
    let cursor = 0;
    for (let turnIndex = 0; turnIndex < 10_000; turnIndex++) {
        const turn = turns.get(`turn-${turnIndex}`);
        if (!turn)
            return '';
        if (index < cursor + turn.length)
            return `turn-${turnIndex}`;
        cursor += turn.length;
    }
    return '';
}
