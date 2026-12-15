// src/clm/types.ts
// Shared types for the CLM (Live Context Module).
// RF-CLM-010, RF-CLM-011 — wire format for messages, blocks, and snapshots.
export function isLiveContextMessage(v) {
    return typeof v === 'object' && v !== null && typeof v.role === 'string';
}
export function isDocumentBlock(v) {
    if (typeof v !== 'object' || v === null)
        return false;
    const r = v;
    return (typeof r.index === 'number' &&
        typeof r.id === 'string' &&
        typeof r.role === 'string' &&
        typeof r.protected === 'boolean' &&
        typeof r.header === 'string' &&
        typeof r.body === 'string' &&
        typeof r.source === 'object' && r.source !== null);
}
