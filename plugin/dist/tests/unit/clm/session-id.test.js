import { afterEach, describe, expect, it } from 'vitest';
import { resolveClmSessionId, resetClmSessionIdentityForTests } from '../../../src/clm/session-id.js';
afterEach(() => {
    delete process.env.POLYREPL_SESSION_ID;
    resetClmSessionIdentityForTests();
});
describe('CLM session identity', () => {
    it('uses the explicit configured override', () => {
        process.env.POLYREPL_SESSION_ID = 'configured-session';
        expect(resolveClmSessionId({ sessionManager: { getSessionId: () => 'host-session' } })).toBe('configured-session');
    });
    it('uses the host session manager when available', () => {
        expect(resolveClmSessionId({ sessionManager: { getSessionId: () => 'host-session' } })).toBe('host-session');
    });
    it('uses lifecycle identity for surfaces that have no context', () => {
        expect(resolveClmSessionId({ sessionManager: { getSessionId: () => 'host-session' } })).toBe('host-session');
        expect(resolveClmSessionId()).toBe('host-session');
    });
    it('uses an explicit sessionId provided by host lifecycle events', () => {
        expect(resolveClmSessionId(undefined, 'event-session')).toBe('event-session');
    });
    it('falls back to a stable process identity, not a separate cli namespace', () => {
        expect(resolveClmSessionId()).toMatch(/^proc-\d+$/);
    });
});
