// src/clm/projection.ts
// Digests for source validation. P-14: digestMessages excludes bashExecution commands.
import type { LiveContextMessage } from './types.js';
import { createHash } from 'node:crypto';

/**
 * F-15 / P-14: filter out messages that should not invalidate a checkpoint.
 * bashExecution commands are noise for projection digest; exclude them.
 */
export function selectVisibleMessages(messages: LiveContextMessage[]): LiveContextMessage[] {
  return messages.filter((m) => !(m.role === 'bashExecution' && m.excludeFromContext === true));
}

/** Canonical SHA-256 digest of the message list, suitable for sourceDigest. */
export function digestMessages(messages: LiveContextMessage[]): string {
  const visible = selectVisibleMessages(messages);
  const canon = visible.map((m) => `${m.role}:${JSON.stringify(m.content ?? '')}`).join('\n');
  return createHash('sha256').update(canon).digest('hex');
}