/**
 * Last assistant text of the conversation, or "" when there is none.
 *
 * At tool-execution time the `context` hook of the current turn has already run, so this is the
 * answer of the PREVIOUS turn: the section is one turn behind by construction, in every host.
 */
export declare function entryFromMessages(messages: unknown): string;
/**
 * Same entry, read from the host's session entries (`ctx.sessionManager.getEntries()`).
 *
 * The delegated owner installs no polyrepl hooks (RF-CLMP-I.3), so the render — which runs inside
 * the tool call, not in a hook — is the only place where the conversation is reachable there.
 */
export declare function entryFromSessionEntries(entries: unknown): string;
