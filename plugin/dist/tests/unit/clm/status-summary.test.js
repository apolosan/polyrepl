// tests/unit/clm/status-summary.test.ts
// RF-CLM-STATUS: richer /polyrepl clm status output when CLM is on or debug.
// Sources observable from session state: mode, sessionId, documentId, revision,
// blockCount, pendingBufferOps, liveContextPath, debugLogPath. Security (R7): the
// summary NEVER includes raw block bodies - bodies are routed through redactBody.
import { describe, expect, it } from 'vitest';
import { summarizeClmState, } from '../../../src/clm/status-summary.js';
const baseSnapshot = (over) => ({
    version: 1,
    revision: 7,
    baselineDigest: 'doc:test:7',
    documentId: 'doc:test:7',
    stableDocument: true,
    text: '(LIVE_CONTEXT omitted)',
    messages: [],
    blocks: [
        { index: 0, id: 'b-0-user', role: 'user', protected: true,
            header: '[0] user (b-0-user, protected)',
            body: 'SECRET_USER_BODY_should_not_leak',
            source: { role: 'user', content: 'hi' } },
        { index: 1, id: 'b-1-assistant', role: 'assistant', protected: false,
            header: '[1] assistant (b-1-assistant)',
            body: 'SECRET_ASSISTANT_BODY_should_not_leak',
            source: { role: 'assistant', content: 'hi' } },
    ],
    ...over,
});
const baseInput = (over) => ({
    mode: 'on',
    sessionId: 'sess-1',
    ...over,
});
describe('clm/status-summary (RF-CLM-STATUS)', () => {
    it('RF-CLM-STATUS-01: mode=off returns minimal text - only the mode', () => {
        const out = summarizeClmState(baseInput({ mode: 'off' }));
        expect(out.text).toContain('off');
        expect(out.text).not.toMatch(/revision|documentId|blocks/);
    });
    it('RF-CLM-STATUS-02: mode=on shows mode + session id even without snapshot', () => {
        const out = summarizeClmState(baseInput({ mode: 'on' }));
        expect(out.text).toContain('on');
        expect(out.text).toContain('sess-1');
    });
    it('RF-CLM-STATUS-03: with snapshot, shows documentId + revision + blockCount', () => {
        const out = summarizeClmState(baseInput({ mode: 'on', snapshot: baseSnapshot() }));
        expect(out.text).toContain('doc:test:7');
        expect(out.text).toContain('r=7');
        expect(out.text).toMatch(/2 blocks/);
    });
    it('RF-CLM-STATUS-04: mode=debug adds liveContextPath and debugLogPath', () => {
        const out = summarizeClmState(baseInput({
            mode: 'debug',
            snapshot: baseSnapshot(),
            liveContextPath: '/tmp/pi-live-context-sess-1',
            debugLogPath: '/home/u/.agent/polyrepl-clm/debug.log',
        }));
        expect(out.text).toContain('debug');
        expect(out.text).toContain('/tmp/pi-live-context-sess-1');
        expect(out.text).toContain('/home/u/.agent/polyrepl-clm/debug.log');
    });
    it('RF-CLM-STATUS-05: pendingBufferOps > 0 is reported', () => {
        const out = summarizeClmState(baseInput({
            mode: 'on', snapshot: baseSnapshot(), pendingBufferOps: 3,
        }));
        expect(out.text).toContain('3 pending');
    });
    it('RF-CLM-STATUS-06: pendingBufferOps = 0 is NOT shown (anti-noise)', () => {
        const out = summarizeClmState(baseInput({
            mode: 'on', snapshot: baseSnapshot(), pendingBufferOps: 0,
        }));
        expect(out.text).not.toMatch(/pending/);
    });
    it('RNF-CLM-STATUS-04 (R7): summary NEVER includes raw block bodies', () => {
        const out = summarizeClmState(baseInput({ mode: 'debug', snapshot: baseSnapshot() }));
        expect(out.text).not.toContain('SECRET_USER_BODY_should_not_leak');
        expect(out.text).not.toContain('SECRET_ASSISTANT_BODY_should_not_leak');
    });
    it('RNF-CLM-STATUS-02: output is concise (< 2 KB)', () => {
        const out = summarizeClmState(baseInput({
            mode: 'debug',
            snapshot: baseSnapshot({ revision: 99, blocks: Array.from({ length: 50 }, (_, i) => ({
                    index: i, id: 'b-' + i, role: 'user', protected: false,
                    header: '[' + i + '] user', body: 'x'.repeat(200),
                    source: { role: 'user', content: 'x' },
                })) }),
            pendingBufferOps: 50,
            liveContextPath: '/tmp/pi-live-context-sess-1-abcdef0123',
            debugLogPath: '/home/u/.agent/polyrepl-clm/debug.log',
        }));
        expect(out.text.length).toBeLessThan(2048);
    });
    it('RNF-CLM-STATUS-01: summary completes in <10 ms (per call)', () => {
        const inp = baseInput({ mode: 'debug', snapshot: baseSnapshot() });
        const start = performance.now();
        for (let i = 0; i < 100; i++)
            summarizeClmState(inp);
        const avg = (performance.now() - start) / 100;
        expect(avg).toBeLessThan(10);
    });
    it('RF-CLM-STATUS-07: details object is machine-readable DTO', () => {
        const out = summarizeClmState(baseInput({ mode: 'on', snapshot: baseSnapshot() }));
        expect(out.details).toMatchObject({
            mode: 'on',
            sessionId: 'sess-1',
            revision: 7,
            documentId: 'doc:test:7',
            blockCount: 2,
        });
    });
    it('RF-CLM-STATUS-08: en-us and pt-br templates both produce non-empty text', () => {
        const en = summarizeClmState(baseInput({ mode: 'on', snapshot: baseSnapshot(), locale: 'en-us' }));
        const pt = summarizeClmState(baseInput({ mode: 'on', snapshot: baseSnapshot(), locale: 'pt-br' }));
        expect(en.text.length).toBeGreaterThan(5);
        expect(pt.text.length).toBeGreaterThan(5);
    });
    it('RF-CLM-STATUS-09 (RNF-CLM-TOKENS-MIRROR): mode=on shows the physical mirror path whenever provided (not only debug)', () => {
        const mirror = '/proj/.agent/clm/pi-clm-polyrepl-sess-1/LIVE_CONTEXT.md';
        const out = summarizeClmState(baseInput({
            mode: 'on',
            snapshot: baseSnapshot(),
            liveContextPath: mirror,
        }));
        expect(out.text).toContain(mirror);
        expect(out.details.liveContextPath).toBe(mirror);
    });
    it('RF-CLM-STATUS-10 (RNF-CLM-TOKENS): managed/injected sizes render in TOKENS, never in KB', () => {
        const out = summarizeClmState(baseInput({ mode: 'on', snapshot: baseSnapshot() }));
        expect(out.text).toMatch(/managed=\d+ tok/);
        expect(out.text).toMatch(/injected=\d+ tok/);
        expect(out.text).not.toMatch(/KB|MB/);
        // Byte counters remain part of the machine-readable DTO.
        expect(typeof out.details.managedBytes).toBe('number');
        expect(typeof out.details.injectedBytes).toBe('number');
    });
});
