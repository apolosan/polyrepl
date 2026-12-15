const HEADER_RE = /^\[(\d+)\]\s+(\S+)\s+\(([^,)]+)(?:,\s*protected)?\)/;
export function parseBlockHeader(header) {
    const m = HEADER_RE.exec(header);
    if (!m)
        return null;
    return {
        index: parseInt(m[1], 10),
        role: m[2],
        id: m[3],
        protected: header.includes("protected"),
    };
}
export function verifyBlockIntegrity(block) {
    const p = parseBlockHeader(block.header);
    if (!p) {
        return { ok: false, mismatch: `unparseable header: ${block.header}` };
    }
    if (p.id !== block.id) {
        return { ok: false, mismatch: `id mismatch: header=${p.id} block=${block.id}` };
    }
    if (p.role !== block.role) {
        return { ok: false, mismatch: `role mismatch: header=${p.role} block=${block.role}` };
    }
    if (p.protected !== block.protected) {
        return { ok: false, mismatch: `protected mismatch: header=${p.protected} block=${block.protected}` };
    }
    return { ok: true };
}
export function detectBlockMismatches(blocks) {
    return blocks.filter((b) => !verifyBlockIntegrity(b).ok);
}
