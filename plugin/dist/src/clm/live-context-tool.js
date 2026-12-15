// src/clm/live-context-tool.ts
// Step 8 in CLM_INTEGRATION_PROPOSAL.md: the live_context tool.
// Operations: headers | read | edit | add | remove. Buffer-capped (F-03 / P-03).
// Body-validated (F-02 / P-02). Tool is no-op when POLYREPL_CLM is OFF (D5).
import { Type } from '@sinclair/typebox';
import { ClmEditBuffer } from './buffer.js';
import { isClmEnabled } from './config.js';
import { redactBody, validateBodySafety } from './redact-body.js';
import { makeMirrorSnapshot } from './mirror-snapshot.js';
import { renderContextDocument, applyContextDocument } from './context-document.js';
import { resolveClmAnnotationSession } from './annotation-identity.js';
const sessionBuffer = new Map();
const sessionSnapshot = new Map();
export function _resetClmSessionForTests(sessionId) {
    sessionBuffer.delete(sessionId);
    sessionSnapshot.delete(sessionId);
}
export function _setClmSnapshotForTests(sessionId, snap) {
    sessionSnapshot.set(sessionId, snap);
}
function getBuffer(sessionId) {
    let buf = sessionBuffer.get(sessionId);
    if (!buf) {
        buf = new ClmEditBuffer();
        sessionBuffer.set(sessionId, buf);
    }
    return buf;
}
const OpSchema = Type.Union([
    Type.Object({ op: Type.Literal('headers') }),
    Type.Object({ op: Type.Literal('read'), block_id: Type.String() }),
    Type.Object({ op: Type.Literal('edit'), block_id: Type.String(), body: Type.String() }),
    Type.Object({ op: Type.Literal('add'), new_id: Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
        role: Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_.:-]*$' }),
        body: Type.String() }),
    Type.Object({ op: Type.Literal('remove'), block_id: Type.String() }),
]);
export const liveContextTool = {
    name: 'live_context',
    label: 'Live Context',
    description: 'Structural edits to the mirrored conversation context. ' +
        'ONLY the main LLM can use this tool; sub-LLMs read the mirror but cannot edit.',
    parameters: OpSchema,
    async execute(_id, params, ctx) {
        if (!isClmEnabled()) {
            return { content: [{ type: 'text', text: 'POLYREPL_CLM is off.' }] };
        }
        const sessionId = resolveClmAnnotationSession(ctx);
        const snap = sessionSnapshot.get(sessionId);
        switch (params.op) {
            case 'headers': {
                if (!snap)
                    return { content: [{ type: 'text', text: '[]' }] };
                const ms = makeMirrorSnapshot(snap, sessionId);
                return { content: [{ type: 'text', text: JSON.stringify(ms.headers) }] };
            }
            case 'read': {
                if (!snap)
                    return { content: [{ type: 'text', text: 'null' }] };
                const blk = snap.blocks.find((b) => b.id === params.block_id);
                if (!blk)
                    return { content: [{ type: 'text', text: 'null' }] };
                return { content: [{ type: 'text', text: JSON.stringify({ id: blk.id, role: blk.role, body: redactBody(blk.body) }) }] };
            }
            case 'edit': {
                const v = validateBodySafety(params.body);
                if (!v.ok)
                    throw new Error(v.reason);
                if (snap) {
                    const target = snap.blocks.find((block) => block.id === params.block_id);
                    if (!target)
                        throw new Error(`block not found: ${params.block_id}`);
                    if (target.protected)
                        throw new Error(`block is protected: ${params.block_id}`);
                    if (getBuffer(sessionId).hasPendingRemoveId(params.block_id))
                        throw new Error(`block is already queued for removal: ${params.block_id}`);
                }
                else
                    throw new Error('no live context snapshot is available for editing');
                const op = { kind: 'edit', block_id: params.block_id, body: params.body };
                const r = getBuffer(sessionId).push(op);
                if (!r.ok)
                    throw new Error(r.reason);
                return { content: [{ type: 'text', text: JSON.stringify({ ok: true, op: 'edit', block_id: params.block_id }) }], details: { pending: true } };
            }
            case 'add': {
                if (!/^[A-Za-z0-9_-]+$/.test(String(params.new_id)))
                    throw new Error('new_id must match ^[A-Za-z0-9_-]+$');
                if (!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(String(params.role)))
                    throw new Error('role must match ^[A-Za-z][A-Za-z0-9_.:-]*$');
                const bodyCheck = validateBodySafety(params.body);
                if (!bodyCheck.ok)
                    throw new Error(bodyCheck.reason);
                if (snap?.blocks.some((block) => block.id === params.new_id) || getBuffer(sessionId).hasPendingAddId(params.new_id)) {
                    throw new Error('new_id already exists in the current context or pending edit buffer');
                }
                const op = { kind: 'add', new_id: params.new_id, role: params.role, body: params.body };
                const r = getBuffer(sessionId).push(op);
                if (!r.ok)
                    throw new Error(r.reason);
                return { content: [{ type: 'text', text: JSON.stringify({ ok: true, op: 'add', new_id: params.new_id }) }], details: { pending: true } };
            }
            case 'remove': {
                if (snap) {
                    const target = snap.blocks.find((block) => block.id === params.block_id);
                    if (!target)
                        throw new Error(`block not found: ${params.block_id}`);
                    if (target.protected)
                        throw new Error(`block is protected: ${params.block_id}`);
                    if (getBuffer(sessionId).hasPendingRemoveId(params.block_id))
                        throw new Error(`block is already queued for removal: ${params.block_id}`);
                }
                else
                    throw new Error('no live context snapshot is available for removal');
                const op = { kind: 'remove', block_id: params.block_id };
                const r = getBuffer(sessionId).push(op);
                if (!r.ok)
                    throw new Error(r.reason);
                return { content: [{ type: 'text', text: JSON.stringify({ ok: true, op: 'remove', block_id: params.block_id }) }], details: { pending: true } };
            }
        }
        return { content: [{ type: 'text', text: 'unknown op' }] };
    },
};
// ============================================================================
// Runtime wiring helpers (RF-W3/W4/W6/W7). The pi.on('context'|'turn_end'|
// 'session_start') hooks in src/index.ts import these to coordinate with the
// live_context tool's in-memory buffer and snapshot cache. Same Map keys as
// the tool's sessionId (host session ID, then explicit override, then proc-<pid>).
// ============================================================================
/** Drop the in-memory buffer AND snapshot for a session. Used by the tool on
 *  /reload, by tests, and by session_shutdown. */
export function resetClmSessionForTests(sessionId) {
    sessionBuffer.delete(sessionId);
    sessionSnapshot.delete(sessionId);
}
/** Get the current snapshot (or undefined) for the given session. */
export function getClmSnapshotForSession(sessionId) {
    return sessionSnapshot.get(sessionId);
}
/** Set the current snapshot for the given session. Used by session_start to
 *  rehydrate from a persisted 'live-context-state' session entry. */
export function setClmSnapshotForSession(sessionId, snap) {
    sessionSnapshot.set(sessionId, snap);
}
/** Get the current edit buffer (creating an empty one if needed) for the
 *  session — used by the turn_end hook to drain pending edits. */
/** Count of buffered edit ops waiting to be flushed by the next turn_end. */
export function getClmBufferSize(sessionId) {
    return sessionBuffer.get(sessionId)?.size() ?? 0;
}
/** Canonical sessionId resolver — same rule as the tool. */
export function clmSessionId(ctx, explicitSessionId) {
    return resolveClmAnnotationSession(ctx, explicitSessionId);
}
/** Apply a sequence of buffered edit ops to the current snapshot and write
 *  the result to `mirrorStore` (if provided). Returns the new snapshot and
 *  the ApplyResult. If the session has no snapshot, returns undefined. */
export async function flushClmEdits(sessionId, mirrorStore) {
    const snap = sessionSnapshot.get(sessionId);
    if (!snap)
        return undefined;
    const buf = sessionBuffer.get(sessionId);
    if (!buf || buf.size() === 0)
        return { snapshot: snap, applied: 0 };
    const drained = buf.drain();
    try {
        // Keep each block's identity while applying a batch; generated positional IDs
        // are allowed to change only after the entire batch has been projected.
        const entries = snap.blocks.map((block) => ({
            id: block.id,
            protected: block.protected,
            message: { ...(snap.messages[block.index] ?? block.source), __clmBlockId: block.id },
        }));
        for (const op of drained) {
            if (op.kind === 'add') {
                if (entries.some((entry) => entry.id === op.new_id)) {
                    throw new Error(`CLM add refused: block id already exists (${op.new_id})`);
                }
                const message = { role: op.role, content: op.body, __clmBlockId: op.new_id };
                const lastProtected = entries.length > 0 && entries[entries.length - 1].protected;
                entries.splice(lastProtected ? entries.length - 1 : entries.length, 0, {
                    id: op.new_id, protected: false, message,
                });
                continue;
            }
            const index = entries.findIndex((entry) => entry.id === op.block_id);
            if (index < 0)
                throw new Error(`CLM ${op.kind} refused: block not found (${op.block_id})`);
            const target = entries[index];
            if (target.protected)
                throw new Error(`CLM ${op.kind} refused: block is protected (${op.block_id})`);
            if (op.kind === 'edit') {
                const check = validateBodySafety(op.body);
                if (!check.ok)
                    throw new Error(check.reason);
                target.message = { ...target.message, content: op.body };
            }
            else {
                entries.splice(index, 1);
            }
        }
        const messages = entries.map((entry) => entry.message);
        const next = renderContextDocument(messages, {
            revision: snap.revision + 1,
            documentSeed: snap.documentId.split(':')[1] ?? 'seed',
        });
        // Keep the canonical document validator in the projection path. It rejects
        // truncated/malformed envelopes before changing either memory or disk.
        const validation = applyContextDocument(next, next.text, { editingMode: 'clm' });
        if (!validation.accepted)
            throw new Error(validation.reason ?? 'CLM projection refused');
        // Await durable persistence before publishing the new in-memory snapshot.
        if (mirrorStore)
            await mirrorStore.write(next.text);
        sessionSnapshot.set(sessionId, next);
        return { snapshot: next, applied: drained.length };
    }
    catch (error) {
        // Do not lose user edits after an invalid operation or a filesystem error.
        buf.requeue(drained);
        return {
            snapshot: snap,
            applied: 0,
            reason: error instanceof Error ? error.message : String(error),
        };
    }
}
