// tests/unit/clm/turn-baseline.test.ts
// RF-19 (TurnBaseline): capture raw + effective messages + snapshot at turn_start.
// Plus groupByTurn that groups messages by user-boundary (turn = user..user round-trip).

import { describe, expect, it } from 'vitest';
import {
  groupByTurn,
  newTurnBaseline,
  turnIdForIndex,
} from '../../../src/clm/turn-baseline.js';
import type { LiveContextMessage } from '../../../src/clm/types.js';

const msg = (role: string, content = ''): LiveContextMessage => ({ role, content, timestamp: 0 });

describe('clm/turn-baseline (RF-19)', () => {
  it('RF-19.1: newTurnBaseline captures raw + snapshot from messages', () => {
    const messages: LiveContextMessage[] = [msg('user', 'ask'), msg('assistant', 'reply')];
    const baseline = newTurnBaseline(messages, { sessionId: 's1', revision: 0 });
    expect(baseline.sessionId).toBe('s1');
    expect(baseline.revision).toBe(0);
    expect(baseline.rawMessages).toEqual(messages);
    expect(baseline.snapshot).toBeDefined();
    expect(baseline.snapshot.blocks).toHaveLength(2);
  });

  it('RF-19.2: groupByTurn splits at user boundaries (turn = user..user)', () => {
    const messages: LiveContextMessage[] = [
      msg('user', 'Q1'), msg('assistant', 'A1'), msg('toolResult', 'TR1'),
      msg('user', 'Q2'), msg('assistant', 'A2'),
    ];
    const turns = groupByTurn(messages);
    expect(turns.size).toBe(2);
    const t0 = turns.get('turn-0')!;
    expect(t0.map((m) => m.role)).toEqual(['user', 'assistant', 'toolResult']);
    const t1 = turns.get('turn-1')!;
    expect(t1.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('RF-19.3: turnIdForIndex returns the turn id containing the message index', () => {
    const messages: LiveContextMessage[] = [
      msg('user', 'Q1'), msg('assistant', 'A1'),
      msg('user', 'Q2'), msg('assistant', 'A2'),
    ];
    expect(turnIdForIndex(messages, 0)).toBe('turn-0');
    expect(turnIdForIndex(messages, 2)).toBe('turn-1');
  });

  it('RF-19.4: groupByTurn on empty messages returns empty map', () => {
    expect(groupByTurn([]).size).toBe(0);
  });

  it('RNF-01: newTurnBaseline completes in <5 ms for 100 messages', () => {
    const messages: LiveContextMessage[] = Array.from({ length: 100 }, (_, i) =>
      msg(i % 4 === 0 ? 'user' : 'assistant', `m${i}`));
    const start = performance.now();
    for (let k = 0; k < 50; k++) newTurnBaseline(messages, { sessionId: 's', revision: 0 });
    const avg = (performance.now() - start) / 50;
    expect(avg).toBeLessThan(5);
  });
});
