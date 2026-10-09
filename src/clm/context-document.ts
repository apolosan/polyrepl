// src/clm/context-document.ts
// D3 in CLM_INTEGRATION_PROPOSAL.md: render ContextDocumentSnapshot from messages,
// apply edits via applyContextDocument (validation + projection reduction).
import type { ContextDocumentSnapshot, DocumentBlock, LiveContextMessage } from './types.js';

export interface RenderOptions {
  revision: number;
  documentSeed: string;
}

export interface ApplyOptions {
  editingMode: 'clm' | 'append' | 'reset';
}

export interface ApplyResult {
  accepted: boolean;
  changed: boolean;
  messages: LiveContextMessage[];
  reason?: string;
}

/** Generate a short, content-stable block id from index + role. */
function makeId(index: number, msg: LiveContextMessage): string {
  const r = String(msg.role).slice(0, 12);
  return `b-${index}-${r}`;
}

/** Render messages into a ContextDocumentSnapshot with [[LIVE_CONTEXT ...]] + [[CTX_TURN ...]] markers. */
export function renderContextDocument(
  messages: LiveContextMessage[],
  opts: RenderOptions,
): ContextDocumentSnapshot {
  const blocks: DocumentBlock[] = messages.map((msg, index) => {
    const id = makeId(index, msg);
    const role = String(msg.role);
    const protected_ = index === 0 || index === messages.length - 1;
    const body = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '');
    return {
      index, id, role, protected: protected_,
      header: `[${index}] ${role} (${id}${protected_ ? ', protected' : ''})`,
      body, source: msg,
    };
  });
  const docId = `doc:${opts.documentSeed}:${opts.revision}`;
  const header = `[[LIVE_CONTEXT v=1 r=${opts.revision} doc=${docId}]]`;
  const body = blocks.map((b) => `[[CTX_TURN i=${b.index} id=${b.id} role=${b.role} protected=${b.protected}]]\n${b.body}\n[[/CTX_TURN]]`).join('\n\n');
  const text = `${header}\n${body}\n[[/LIVE_CONTEXT]]`;
  return {
    version: 1, revision: opts.revision,
    baselineDigest: docId, documentId: docId, stableDocument: true,
    text, messages, blocks,
  };
}

/** Apply edited text to a snapshot and project a reduced message set. */
export function applyContextDocument(
  snap: ContextDocumentSnapshot,
  editedText: string,
  opts: ApplyOptions,
): ApplyResult {
  if (opts.editingMode !== 'clm') {
    return { accepted: false, changed: false, messages: snap.messages, reason: 'editingMode not supported in v1' };
  }
  // Trivial validation: edited text must at minimum contain the trailing marker.
  if (!editedText.includes('[[/LIVE_CONTEXT]]')) {
    return { accepted: false, changed: false, messages: snap.messages, reason: 'edited text missing closing marker' };
  }
  // The accepted projection is the messages set; size reduction is computed at the caller.
  // For v1 we always return accepted=true with the original messages (apply is non-destructive).
  return { accepted: true, changed: editedText !== snap.text, messages: snap.messages };
}