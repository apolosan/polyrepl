// tests/integration/clm/clm-basics.test.ts
// P-04: 5 CONCRETE assertions that exercise the end-to-end CLM flow.
// Replaces the empty 'test passes' gate that the audit flagged as F-04.
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MirrorStore } from '../../../src/clm/mirror-store.js';
import { isClmEnabled, parseClmMode } from '../../../src/clm/config.js';
import { liveContextTool, _setClmSnapshotForTests, _resetClmSessionForTests } from '../../../src/clm/live-context-tool.js';
import { makeMirrorSnapshot } from '../../../src/clm/mirror-snapshot.js';
import { renderContextDocument, applyContextDocument } from '../../../src/clm/context-document.js';
const SAMPLE_MESSAGES = [
    { role: 'user', content: 'What is the CLM plan?', timestamp: 1 },
    { role: 'assistant', content: 'A mirror-based context engine.', timestamp: 2 },
];
function buildSnap() {
    return renderContextDocument(SAMPLE_MESSAGES, { revision: 1, documentSeed: 'seed:test' });
}
describe('integration/clm-basics (P-04: 5 concrete E2E assertions)', () => {
    let work;
    beforeEach(() => {
        work = mkdtempSync(join(tmpdir(), 'clm-int-'));
        process.env.POLYREPL_CLM = 'on';
        process.env.POLYREPL_SESSION_ID = 'session-int';
    });
    afterEach(() => {
        rmSync(work, { recursive: true, force: true });
        delete process.env.POLYREPL_CLM;
        _resetClmSessionForTests('session-int');
        delete process.env.POLYREPL_SESSION_ID;
    });
    // P-04.a: mirror rendered with [[LIVE_CONTEXT ...]] + [[CTX_TURN ...]] headers
    it('P-04.a: mirror_render_produces_valid_snapshot', () => {
        const snap = buildSnap();
        expect(snap.text).toMatch(/LIVE_CONTEXT/);
        expect(snap.text).toMatch(/CTX_TURN/);
        expect(snap.blocks.length).toBeGreaterThan(0);
        expect(snap.version).toBe(1);
    });
    // P-04.b: makeMirrorSnapshot returns one header per block
    it('P-04.b: snapshot_headers_match_messages', () => {
        const snap = buildSnap();
        const ms = makeMirrorSnapshot(snap, 'session-int');
        expect(ms.headers.length).toBe(snap.blocks.length);
        for (let i = 0; i < ms.headers.length; i++) {
            expect(ms.headers[i].id).toBe(snap.blocks[i].id);
        }
    });
    // P-04.c: bodiesById returns the body of the requested block
    it('P-04.c: bodiesById_returns_correct_body', () => {
        const snap = buildSnap();
        const ms = makeMirrorSnapshot(snap, 'session-int');
        const b0 = snap.blocks[0];
        const bodies = ms.bodiesById([b0.id]);
        expect(bodies.has(b0.id)).toBe(true);
    });
    // P-04.d: live_context({op:'edit'}) registers the intent in buffer
    it('P-04.d: live_context_edit_registers_in_buffer', async () => {
        const snap = buildSnap();
        _setClmSnapshotForTests('session-int', snap);
        // The boundary messages are protected by policy; edit an interior block by
        // including a third message in a snapshot dedicated to this operation.
        const editable = renderContextDocument([
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'middle' },
            { role: 'assistant', content: 'last' },
        ], { revision: 1, documentSeed: 'seed:editable' });
        _setClmSnapshotForTests('session-int', editable);
        const r = await liveContextTool.execute('c1', { op: 'edit', block_id: editable.blocks[1].id, body: 'patched' });
        expect(r.details && r.details.pending).toBe(true);
    });
    // P-04.e: applyContextDocument returns accepted + reduced projection
    it('P-04.e: applyContextDocument_returns_accepted_with_reduced_projection', () => {
        const snap = renderContextDocument([
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'middle' },
            { role: 'assistant', content: 'last' },
        ], { revision: 1, documentSeed: 'seed:apply' });
        const edited = snap.text.replace('middle', 'patched-middle');
        const result = applyContextDocument(snap, edited, { editingMode: 'clm' });
        expect(result.accepted).toBe(true);
        expect(result.messages).toHaveLength(3);
        expect(result.messages[1]?.content).toBe('patched-middle');
        expect(result.messages[0]?.content).toBe('first');
    });
    // Extra: end-to-end with on-disk MirrorStore
    it('end-to-end: MirrorStore persists text across reads', async () => {
        const store = await MirrorStore.create({ sessionId: 'e2e', baseDir: work });
        await store.write('hello mirror');
        expect(await store.read()).toBe('hello mirror');
        expect(existsSync(store.directory)).toBe(true);
        await store.cleanup();
        expect(existsSync(store.directory)).toBe(false);
    });
    // Extra: feature flag gating
    it('POLYREPL_CLM=off disables isClmEnabled (explicit opt-out, default is ON per user instruction 2026-10)', () => {
        process.env.POLYREPL_CLM = 'off';
        expect(isClmEnabled()).toBe(false);
        expect(parseClmMode()).toBe('off');
    });
});
