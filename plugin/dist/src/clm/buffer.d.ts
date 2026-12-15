export declare const MAX_OPS_PER_TURN = 100;
export type ClmEditOp = {
    kind: 'edit';
    block_id: string;
    body: string;
} | {
    kind: 'add';
    new_id: string;
    role: string;
    body: string;
} | {
    kind: 'remove';
    block_id: string;
};
export type PushResult = {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare class ClmEditBuffer {
    private ops;
    push(op: ClmEditOp): PushResult;
    size(): number;
    hasPendingAddId(id: string): boolean;
    hasPendingRemoveId(id: string): boolean;
    drain(): ClmEditOp[];
    /** Restore drained work after a failed validation or disk write. */
    requeue(ops: readonly ClmEditOp[]): void;
}
