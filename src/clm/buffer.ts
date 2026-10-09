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
  drain(): ClmEditOp[] {
    const out = this.ops;
    this.ops = [];
    return out;
  }
}