import type { LiveContextMessage } from './types.js';
/** Canonical SHA-256 digest of the message list, suitable for sourceDigest. */
export declare function digestMessages(messages: LiveContextMessage[]): string;
