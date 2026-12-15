export const LIVE_CONTEXT_STATE = 'live-context-state';
export function initialLiveContextState() {
    return { version: 1, enabled: true, revision: 0 };
}
/** Extract the latest live-context-state entry from a session entries list. */
export function findLatestLiveContextState(entries) {
    let latest;
    for (const e of entries) {
        if (e?.customType === LIVE_CONTEXT_STATE && e.data && typeof e.data === 'object') {
            latest = e.data;
        }
    }
    return latest;
}
