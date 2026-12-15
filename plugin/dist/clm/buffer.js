// src/clm/buffer.ts
// F-03 / P-03: edit operations buffer is capped at MAX_OPS_PER_TURN (=100).
// Beyond the cap, push() returns explicit refusal — no silent overflow.
export const MAX_OPS_PER_TURN = 100;
// Helper for narrowing
export class ClmEditBuffer {
    ops = [];
    push(op) {
        if (this.ops.length >= MAX_OPS_PER_TURN) {
            return { ok: false, reason: `buffer limit reached; ${MAX_OPS_PER_TURN} ops/turn (P-03)` };
        }
        this.ops.push(op);
        return { ok: true };
    }
    size() { return this.ops.length; }
    hasPendingAddId(id) {
        return this.ops.some((op) => op.kind === 'add' && op.new_id === id);
    }
    hasPendingRemoveId(id) {
        return this.ops.some((op) => op.kind === 'remove' && op.block_id === id);
    }
    drain() {
        const out = this.ops;
        this.ops = [];
        return out;
    }
    /** Restore drained work after a failed validation or disk write. */
    requeue(ops) {
        if (ops.length === 0)
            return;
        if (this.ops.length + ops.length > MAX_OPS_PER_TURN) {
            throw new Error(`cannot restore ${ops.length} CLM operations: buffer limit ${MAX_OPS_PER_TURN} would be exceeded`);
        }
        this.ops = [...ops, ...this.ops];
    }
}
