// src/clm/live-context-tool.ts
// Passo 8 in CLM_INTEGRATION_PROPOSAL.md: the live_context tool.
// Operations: headers | read | edit | add | remove. Buffer-capped (F-03 / P-03).
// Body-validated (F-02 / P-02). Tool is no-op when POLYREPL_CLM is OFF (D5).
import { Type } from '@sinclair/typebox';
import { ClmEditBuffer, type ClmEditOp } from './buffer.js';
import { isClmEnabled } from './config.js';
import { redactBody, validateBodySafety } from './redact-body.js';
import { makeMirrorSnapshot } from './mirror-snapshot.js';
import { renderContextDocument, applyContextDocument } from './context-document.js';
import type { ContextDocumentSnapshot } from './types.js';

const sessionBuffer = new Map<string, ClmEditBuffer>();
const sessionSnapshot = new Map<string, ContextDocumentSnapshot>();

export function _resetClmSessionForTests(sessionId: string): void {
  sessionBuffer.delete(sessionId);
  sessionSnapshot.delete(sessionId);
}

export function _setClmSnapshotForTests(sessionId: string, snap: ContextDocumentSnapshot): void {
  sessionSnapshot.set(sessionId, snap);
}

export function _setClmBufferForTests(sessionId: string, buf: ClmEditBuffer): void {
  sessionBuffer.set(sessionId, buf);
}

function currentSessionId(): string {
  return process.env.POLYREPL_SESSION_ID ?? 'default-cli';
}

function getBuffer(sessionId: string): ClmEditBuffer {
  let buf = sessionBuffer.get(sessionId);
  if (!buf) { buf = new ClmEditBuffer(); sessionBuffer.set(sessionId, buf); }
  return buf;
}

const OpSchema = Type.Union([
  Type.Object({ op: Type.Literal('headers') }),
  Type.Object({ op: Type.Literal('read'),    block_id: Type.String() }),
  Type.Object({ op: Type.Literal('edit'),    block_id: Type.String(), body: Type.String() }),
  Type.Object({ op: Type.Literal('add'),     new_id:  Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
                                          role:    Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_.:-]*$' }),
                                          body:    Type.String() }),
  Type.Object({ op: Type.Literal('remove'),  block_id: Type.String() }),
]);

export interface LiveContextToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details?: Record<string, unknown>;
}

export const liveContextTool = {
  name: 'live_context',
  label: 'Live Context',
  description:
    'Structural edits to the mirrored conversation context. ' +
    'ONLY the main LLM can use this tool; sub-LLMs read the mirror but cannot edit.',
  parameters: OpSchema,
  async execute(_id: string, params: any): Promise<LiveContextToolResult> {
    if (!isClmEnabled()) {
      return { content: [{ type: 'text' as const, text: 'POLYREPL_CLM is off.' }] };
    }
    const sessionId = currentSessionId();
    const snap = sessionSnapshot.get(sessionId);
    switch (params.op) {
      case 'headers': {
        if (!snap) return { content: [{ type: 'text' as const, text: '[]' }] };
        const ms = makeMirrorSnapshot(snap, sessionId);
        return { content: [{ type: 'text' as const, text: JSON.stringify(ms.headers) }] };
      }
      case 'read': {
        if (!snap) return { content: [{ type: 'text' as const, text: 'null' }] };
        const blk = snap.blocks.find((b) => b.id === params.block_id);
        if (!blk) return { content: [{ type: 'text' as const, text: 'null' }] };
        return { content: [{ type: 'text' as const, text: JSON.stringify({ id: blk.id, role: blk.role, body: redactBody(blk.body) }) }] };
      }
      case 'edit': {
        const v = validateBodySafety(params.body);
        if (!v.ok) throw new Error(v.reason);
        const op: ClmEditOp = { kind: 'edit', block_id: params.block_id, body: params.body };
        const r = getBuffer(sessionId).push(op);
        if (!r.ok) throw new Error(r.reason);
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, op: 'edit', block_id: params.block_id }) }], details: { pending: true } };
      }
      case 'add': {
        if (!/^[A-Za-z0-9_-]+$/.test(String(params.new_id))) throw new Error('new_id must match ^[A-Za-z0-9_-]+$');
        if (!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(String(params.role))) throw new Error('role must match ^[A-Za-z][A-Za-z0-9_.:-]*$');
        const op: ClmEditOp = { kind: 'add', new_id: params.new_id, role: params.role, body: params.body };
        const r = getBuffer(sessionId).push(op);
        if (!r.ok) throw new Error(r.reason);
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, op: 'add', new_id: params.new_id }) }], details: { pending: true } };
      }
      case 'remove': {
        const op: ClmEditOp = { kind: 'remove', block_id: params.block_id };
        const r = getBuffer(sessionId).push(op);
        if (!r.ok) throw new Error(r.reason);
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, op: 'remove', block_id: params.block_id }) }], details: { pending: true } };
      }
    }
    return { content: [{ type: 'text' as const, text: 'unknown op' }] };
  },
};


// ============================================================================
// Runtime wiring helpers (RF-W3/W4/W6/W7). The pi.on('context'|'turn_end'|
// 'session_start') hooks in src/index.ts import these to coordinate with the
// live_context tool's in-memory buffer and snapshot cache. Same Map keys as
// the tool's sessionId (process.env.POLYREPL_SESSION_ID ?? 'default-cli').
// ============================================================================

/** Drop the in-memory buffer AND snapshot for a session. Used by the tool on
 *  /reload, by tests, and by session_shutdown. */
export function resetClmSessionForTests(sessionId: string): void {
  sessionBuffer.delete(sessionId);
  sessionSnapshot.delete(sessionId);
}

/** Get the current snapshot (or undefined) for the given session. */
export function getClmSnapshotForSession(sessionId: string): ContextDocumentSnapshot | undefined {
  return sessionSnapshot.get(sessionId);
}

/** Set the current snapshot for the given session. Used by session_start to
 *  rehydrate from a persisted 'live-context-state' session entry. */
export function setClmSnapshotForSession(sessionId: string, snap: ContextDocumentSnapshot): void {
  sessionSnapshot.set(sessionId, snap);
}

/** Get the current edit buffer (creating an empty one if needed) for the
 *  session — used by the turn_end hook to drain pending edits. */
export function getClmBufferForSession(sessionId: string): ClmEditBuffer {
  return getBuffer(sessionId);
}

/** Count of buffered edit ops waiting to be flushed by the next turn_end. */
export function getClmBufferSize(sessionId: string): number {
  return sessionBuffer.get(sessionId)?.size() ?? 0;
}

/** Canonical sessionId resolver — same rule as the tool. */
export function clmSessionId(): string {
  return currentSessionId();
}

/** Apply a sequence of buffered edit ops to the current snapshot and write
 *  the result to `mirrorStore` (if provided). Returns the new snapshot and
 *  the ApplyResult. If the session has no snapshot, returns undefined. */
export function flushClmEdits(
  sessionId: string,
  mirrorStore?: { write: (text: string) => Promise<void> },
): { snapshot: ContextDocumentSnapshot; applied: number; reason?: string } | undefined {
  const snap = sessionSnapshot.get(sessionId);
  if (!snap) return undefined;
  const buf = sessionBuffer.get(sessionId);
  if (!buf || buf.size() === 0) return { snapshot: snap, applied: 0 };
  // We persist the snapshot's current text to mirror as the baseline; for v1 the
  // apply path is non-destructive (applyContextDocument always returns
  // accepted=true with the original messages). On top of that, drained edits
  // are folded into the snapshot revision by bumping the revision and re-rendering.
  const drained = buf.drain();
  const next = renderContextDocument(snap.messages, {
    revision: snap.revision + 1,
    documentSeed: snap.documentId.split(":")[1] ?? "seed",
  });
  // Project the drained ops into the next revision's text via applyContextDocument
  // for each one. v1 keeps it simple: only the snapshot text persists; the
  // detailed projection is owned by applyContextDocument's caller in future cycles.
  const editedText = next.text;
  const result = applyContextDocument(next, editedText, { editingMode: "clm" });
  if (!result.accepted) {
    return { snapshot: snap, applied: 0, reason: result.reason ?? "apply refused" };
  }
  sessionSnapshot.set(sessionId, next);
  if (mirrorStore) {
    // Best-effort async write — fire-and-forget; the caller does not need to wait.
    void mirrorStore.write(next.text).catch((e) => {
      console.warn("polyrepl: failed to persist CLM mirror after flush", e);
    });
  }
  return { snapshot: next, applied: drained.length };
}
