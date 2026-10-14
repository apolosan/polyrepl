// src/clm/context-document.ts
// Render and safely project the editable CLM document protocol.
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

function makeId(index: number, msg: LiveContextMessage): string {
  const explicit = msg.__clmBlockId;
  if (typeof explicit === 'string' && /^[A-Za-z0-9_-]+$/.test(explicit)) return explicit;
  const role = String(msg.role).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 12) || 'message';
  return `b-${index}-${role}`;
}

/** The envelope is line-oriented; escape marker prefixes in user content to keep it unambiguous. */
function encodeBody(body: string): string {
  return body.replace(/\[\[/g, '\\[[');
}

function decodeBody(body: string): string {
  return body.replace(/\\\[\[/g, '[[');
}

/** Render messages into a versioned ContextDocumentSnapshot. */
export function renderContextDocument(
  messages: LiveContextMessage[],
  opts: RenderOptions,
): ContextDocumentSnapshot {
  const blocks: DocumentBlock[] = messages.map((msg, index) => {
    const id = makeId(index, msg);
    const roleToken = String(msg.role).replace(/[^A-Za-z0-9_.:-]/g, '-') || 'message';
    const role = /^[A-Za-z]/.test(roleToken) ? roleToken : `role-${roleToken}`;
    const protected_ = index === 0 || index === messages.length - 1;
    const rawBody = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '');
    return {
      index, id, role, protected: protected_,
      header: `[${index}] ${role} (${id}${protected_ ? ', protected' : ''})`,
      body: rawBody,
      source: msg,
    };
  });
  // Session IDs are external input; keep the header single-line and unambiguous.
  const safeSeed = opts.documentSeed.replace(/[^A-Za-z0-9_.:-]/g, "-").slice(0, 200) || "session";
  const docId = `doc:${safeSeed}:${opts.revision}`;
  const header = `[[LIVE_CONTEXT v=1 r=${opts.revision} doc=${docId}]]`;
  const body = blocks.map((block) =>
    `[[CTX_TURN i=${block.index} id=${block.id} role=${block.role} protected=${block.protected}]]\n${encodeBody(block.body)}\n[[/CTX_TURN]]`,
  ).join('\n\n');
  const text = `${header}\n${body}\n[[/LIVE_CONTEXT]]`;
  return {
    version: 1, revision: opts.revision,
    baselineDigest: docId, documentId: docId, stableDocument: true,
    text, messages, blocks,
  };
}

interface ParsedBlock {
  index: number;
  id: string;
  role: string;
  protected: boolean;
  body: string;
}

function reject(snap: ContextDocumentSnapshot, reason: string): ApplyResult {
  return { accepted: false, changed: false, messages: snap.messages, reason };
}

/**
 * Validate the complete envelope and project body edits/removals onto the message set.
 * Structural edits are restricted to the original ordered blocks: additions go through the
 * explicit `live_context add` operation, protected blocks cannot be removed or edited, and
 * unknown/duplicated/reordered block IDs are refused rather than silently ignored.
 */
export function applyContextDocument(
  snap: ContextDocumentSnapshot,
  editedText: string,
  opts: ApplyOptions,
): ApplyResult {
  if (opts.editingMode !== 'clm') return reject(snap, 'editingMode not supported in v1');
  if (typeof editedText !== 'string' || editedText.length > 8_000_000) {
    return reject(snap, 'edited document is not text or exceeds the 8 MB limit');
  }

  const text = editedText.replace(/\r\n/g, '\n');
  const header = /^\[\[LIVE_CONTEXT v=1 r=(\d+) doc=([^\]\n]+)\]\]\n/.exec(text);
  if (!header) return reject(snap, 'edited document has an invalid or missing LIVE_CONTEXT header');
  if (Number(header[1]) !== snap.revision || header[2] !== snap.documentId) {
    return reject(snap, 'edited document revision or document ID does not match the current snapshot');
  }
  const footer = '\n[[/LIVE_CONTEXT]]';
  if (!text.endsWith(footer) || text.indexOf('[[/LIVE_CONTEXT]]') !== text.length - '[[/LIVE_CONTEXT]]'.length) {
    return reject(snap, 'edited document is missing a unique closing marker');
  }

  const content = text.slice(header[0].length, text.length - footer.length);
  const parsed: ParsedBlock[] = [];
  let cursor = 0;
  const openPattern = /^\[\[CTX_TURN i=(\d+) id=([A-Za-z0-9_-]+) role=([A-Za-z][A-Za-z0-9_.:-]*) protected=(true|false)\]\]\n/;
  while (cursor < content.length) {
    while (content.startsWith('\n', cursor)) cursor++;
    if (cursor >= content.length) break;
    const open = openPattern.exec(content.slice(cursor));
    if (!open) return reject(snap, `malformed CTX_TURN header at character ${cursor}`);
    cursor += open[0].length;
    const closeAt = content.indexOf('\n[[/CTX_TURN]]', cursor);
    if (closeAt < 0) return reject(snap, `block ${open[2]} is missing its closing marker`);
    parsed.push({
      index: Number(open[1]), id: open[2]!, role: open[3]!, protected: open[4] === 'true',
      body: decodeBody(content.slice(cursor, closeAt)),
    });
    cursor = closeAt + '\n[[/CTX_TURN]]'.length;
    if (parsed.length > snap.blocks.length) return reject(snap, 'edited document contains additional blocks');
  }

  const originalById = new Map(snap.blocks.map((block) => [block.id, block]));
  const seen = new Set<string>();
  let previousIndex = -1;
  for (const block of parsed) {
    const original = originalById.get(block.id);
    if (!original) return reject(snap, `unknown block ID: ${block.id}`);
    if (seen.has(block.id)) return reject(snap, `duplicate block ID: ${block.id}`);
    seen.add(block.id);
    if (block.index !== original.index) return reject(snap, `block index changed for ${block.id}`);
    if (block.index <= previousIndex) return reject(snap, 'blocks were reordered');
    previousIndex = block.index;
    if (block.role !== original.role || block.protected !== original.protected) {
      return reject(snap, `block metadata was modified for ${block.id}`);
    }
    if (original.protected && block.body !== original.body) {
      return reject(snap, `protected block cannot be edited: ${block.id}`);
    }
  }

  for (const block of snap.blocks) {
    if (block.protected && !seen.has(block.id)) {
      return reject(snap, `protected block cannot be removed: ${block.id}`);
    }
  }

  const messages: LiveContextMessage[] = [];
  for (const block of parsed) {
    const original = originalById.get(block.id)!;
    const source = snap.messages[original.index] ?? original.source;
    messages.push({
      ...source,
      __clmBlockId: block.id,
      ...(block.body === original.body ? {} : { content: block.body }),
    });
  }
  return { accepted: true, changed: editedText !== snap.text, messages };
}
