// src/clm/buffer.ts
// F-03 / P-03: edit operations buffer is capped at MAX_OPS_PER_TURN (=100).
// Beyond the cap, push() returns explicit refusal — no silent overflow.

export const MAX_OPS_PER_TURN = 100;

export type ClmEditOp =
  | { kind: 'edit'; block_id: string; body: string }
  | { kind: 'add'; new_id: string; role: string; body: string }
  | { kind: 'remove'; block_id: string };

export type PushResult = { ok: true } | { ok: false; reason: string };
// Helper for narrowing
export function failReason(r: PushResult): string {
  return r.ok ? '' : r.reason;
}

export class ClmEditBuffer {
  private ops: ClmEditOp[] = [];
  push(op: ClmEditOp): PushResult {
    if (this.ops.length >= MAX_OPS_PER_TURN) {
      return { ok: false, reason: `buffer limit reached; ${MAX_OPS_PER_TURN} ops/turn (P-03)` };
    }
    this.ops.push(op);
    return { ok: true };
  }
  size(): number { return this.ops.length; }
  hasPendingAddId(id: string): boolean {
    return this.ops.some((op) => op.kind === 'add' && op.new_id === id);
  }
  hasPendingRemoveId(id: string): boolean {
    return this.ops.some((op) => op.kind === 'remove' && op.block_id === id);
  }
  drain(): ClmEditOp[] {
    const out = this.ops;
    this.ops = [];
    return out;
  }
  /** Restore drained work after a failed validation or disk write. */
  requeue(ops: readonly ClmEditOp[]): void {
    if (ops.length === 0) return;
    if (this.ops.length + ops.length > MAX_OPS_PER_TURN) {
      throw new Error(`cannot restore ${ops.length} CLM operations: buffer limit ${MAX_OPS_PER_TURN} would be exceeded`);
    }
    this.ops = [...ops, ...this.ops];
  }
}