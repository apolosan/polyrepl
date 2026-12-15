import { createHash } from 'node:crypto';
/**
 * F-15 / P-14: filter out messages that should not invalidate a checkpoint.
 * bashExecution commands are noise for projection digest; exclude them.
 */
function selectVisibleMessages(messages) {
    return messages.filter((m) => !(m.role === 'bashExecution' && m.excludeFromContext === true));
}
/** Canonical SHA-256 digest of the message list, suitable for sourceDigest. */
export function digestMessages(messages) {
    const visible = selectVisibleMessages(messages);
    const canon = visible.map((m) => `${m.role}:${JSON.stringify(m.content ?? '')}`).join('\n');
    return createHash('sha256').update(canon).digest('hex');
}
