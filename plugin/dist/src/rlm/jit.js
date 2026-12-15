// M2 (=M5) — RF-18: primitivos JIT sobre strings grandes no REPL.
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Print-gating: peek/grep/partition devolvem FATIAS/metadata, nunca o corpo.
class CtxVarNotFoundError extends Error {
    constructor(name) {
        super(`CTX_VAR_NOT_FOUND: ${name}`);
        this.name = "CtxVarNotFoundError";
    }
}
export function createCtxStore() {
    const vars = new Map();
    const requireVar = (name) => {
        const v = vars.get(name);
        if (v === undefined)
            throw new CtxVarNotFoundError(name);
        return v;
    };
    return {
        set: (name, value) => void vars.set(name, String(value)),
        has: (name) => vars.has(name),
        get: requireVar,
        peek: (name, maxBytes) => requireVar(name).slice(0, Math.max(0, maxBytes)),
        grep: (name, pattern) => {
            const value = requireVar(name);
            const hits = [];
            let offset = 0;
            let lineNumber = 0;
            for (const line of value.split("\n")) {
                lineNumber++;
                if (pattern.test(line))
                    hits.push({ lineNumber, offset, line });
                offset += line.length + 1;
            }
            return hits;
        },
        partition: (name, n) => {
            const value = requireVar(name);
            const count = Math.max(1, Math.floor(n));
            const size = Math.ceil(value.length / count);
            const out = [];
            for (let i = 0, k = 0; i < value.length || (i === 0 && value.length === 0); i += size, k++) {
                out.push({ index: k, offset: i, text: value.slice(i, i + size) });
                if (value.length === 0)
                    break;
            }
            return out;
        },
    };
}
