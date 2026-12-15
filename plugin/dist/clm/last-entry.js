// src/clm/last-entry.ts
// RF-CLM-IDX-09: the [CLM] section shows ONE entry — the last assistant text of the session —
// computed from the messages every host already delivers. No provider detection, no foreign
// document, no file owned by another process.
const POLYREPL_ENVELOPE = /^(?:Error: )?## \[[^\]\n]+\]\n```[^\n]*\n[^\n]* polyrepl=\d+\.\d+\.\d+/;
/** Text of a message: a plain string, or the `text` parts of a parts array. */
function textOf(content) {
    if (typeof content === "string")
        return content;
    if (!Array.isArray(content))
        return "";
    const out = [];
    for (const part of content) {
        if (part?.type === "text" && typeof part.text === "string")
            out.push(part.text);
    }
    return out.join("");
}
/** An entry is usable when it carries text and is not polyrepl's own envelope (never quote itself). */
function isIndexable(text) {
    const trimmed = text.trim();
    if (trimmed === "")
        return false;
    return !POLYREPL_ENVELOPE.test(trimmed);
}
/**
 * Last assistant text of the conversation, or "" when there is none.
 *
 * At tool-execution time the `context` hook of the current turn has already run, so this is the
 * answer of the PREVIOUS turn: the section is one turn behind by construction, in every host.
 */
export function entryFromMessages(messages) {
    if (!Array.isArray(messages))
        return "";
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (message === null || typeof message !== "object" || message.role !== "assistant")
            continue;
        const text = textOf(message.content);
        if (isIndexable(text))
            return text.trim();
    }
    return "";
}
/**
 * Same entry, read from the host's session entries (`ctx.sessionManager.getEntries()`).
 *
 * The delegated owner installs no polyrepl hooks (RF-CLMP-I.3), so the render — which runs inside
 * the tool call, not in a hook — is the only place where the conversation is reachable there.
 */
export function entryFromSessionEntries(entries) {
    if (!Array.isArray(entries))
        return "";
    const messages = [];
    for (const item of entries) {
        const entry = item;
        if (entry?.type === "message" && entry.message !== undefined)
            messages.push(entry.message);
    }
    return entryFromMessages(messages);
}
