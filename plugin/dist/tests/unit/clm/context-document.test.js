import { describe, expect, it } from 'vitest';
import { applyContextDocument, renderContextDocument } from '../../../src/clm/context-document.js';
function fixture() {
    return renderContextDocument([
        { role: 'user', content: 'protected beginning' },
        { role: 'assistant', content: 'editable middle' },
        { role: 'assistant', content: 'protected ending' },
    ], { revision: 4, documentSeed: 'test-context' });
}
describe('CLM context document parsing and projection', () => {
    it('applies editable body changes into the returned message projection', () => {
        const snap = fixture();
        const edited = snap.text.replace('editable middle', 'reduced middle');
        const result = applyContextDocument(snap, edited, { editingMode: 'clm' });
        expect(result.accepted).toBe(true);
        expect(result.changed).toBe(true);
        expect(result.messages.map((message) => message.content)).toEqual([
            'protected beginning', 'reduced middle', 'protected ending',
        ]);
    });
    it('allows removing a non-protected block while preserving order and protected boundaries', () => {
        const snap = fixture();
        const id = snap.blocks[1].id;
        const edited = snap.text.replace(new RegExp(`\\[\\[CTX_TURN i=1 id=${id}[^\\n]*\\]\\]\\n[\\s\\S]*?\\n\\[\\[/CTX_TURN\\]\\]\\n?\\n?`), '');
        const result = applyContextDocument(snap, edited, { editingMode: 'clm' });
        expect(result.accepted).toBe(true);
        expect(result.messages.map((message) => message.content)).toEqual(['protected beginning', 'protected ending']);
        const rerendered = renderContextDocument(result.messages, { revision: 5, documentSeed: 'test-context' });
        expect(rerendered.blocks.map((block) => block.id)).toEqual([snap.blocks[0].id, snap.blocks[2].id]);
    });
    it('rejects edits to protected blocks and removal of protected boundaries', () => {
        const snap = fixture();
        const edited = snap.text.replace('protected beginning', 'rewritten beginning');
        expect(applyContextDocument(snap, edited, { editingMode: 'clm' })).toMatchObject({
            accepted: false, reason: expect.stringMatching(/protected block cannot be edited/),
        });
        const firstStart = snap.text.indexOf('[[CTX_TURN i=0');
        const firstEnd = snap.text.indexOf('\n[[/CTX_TURN]]', firstStart) + '\n[[/CTX_TURN]]'.length;
        const missingFirst = snap.text.slice(0, firstStart) + snap.text.slice(firstEnd);
        expect(applyContextDocument(snap, missingFirst, { editingMode: 'clm' })).toMatchObject({
            accepted: false, reason: expect.stringMatching(/protected block cannot be removed/),
        });
    });
    it('rejects missing markers, altered metadata, duplicate ids, and stale revisions', () => {
        const snap = fixture();
        expect(applyContextDocument(snap, snap.text.replace('[[/LIVE_CONTEXT]]', ''), { editingMode: 'clm' }).accepted).toBe(false);
        expect(applyContextDocument(snap, snap.text.replace('protected=false', 'protected=true'), { editingMode: 'clm' }).accepted).toBe(false);
        const duplicate = snap.text.replace('[[/LIVE_CONTEXT]]', `${snap.text.match(/\\[\\[CTX_TURN i=1[^\\n]*\\]\\][\\s\\S]*?\\[\\[\\/CTX_TURN\\]\\]/)?.[0]}\n[[/LIVE_CONTEXT]]`);
        expect(applyContextDocument(snap, duplicate, { editingMode: 'clm' }).accepted).toBe(false);
        expect(applyContextDocument(snap, snap.text.replace('r=4', 'r=3'), { editingMode: 'clm' }).accepted).toBe(false);
    });
    it('escapes control marker prefixes inside message bodies without losing the original text', () => {
        const snap = renderContextDocument([
            { role: 'user', content: 'literal [[/CTX_TURN]] in body' },
            { role: 'assistant', content: 'end' },
        ], { revision: 1, documentSeed: 'markers' });
        expect(snap.text).toContain('\\[[/CTX_TURN]]');
        const result = applyContextDocument(snap, snap.text, { editingMode: 'clm' });
        expect(result.accepted).toBe(true);
        expect(result.messages[0]?.content).toBe('literal [[/CTX_TURN]] in body');
    });
});
