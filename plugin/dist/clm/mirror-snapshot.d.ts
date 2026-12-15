import type { ContextDocumentSnapshot } from './types.js';
export interface MirrorSnapshotHeader {
    readonly id: string;
    readonly role: string;
    readonly index: number;
    readonly protected: boolean;
}
export interface MirrorSnapshotMeta {
    readonly sessionId: string;
    readonly revision: number;
    readonly documentId: string;
    readonly stableDocument: boolean;
}
export interface MirrorSnapshot {
    readonly meta: MirrorSnapshotMeta;
    readonly headers: ReadonlyArray<MirrorSnapshotHeader>;
    /** Bodies on demand, after P-02 redaction. Returns frozen ReadonlyMap. */
    bodiesById(blockIds: readonly string[]): ReadonlyMap<string, string>;
}
export declare function makeMirrorSnapshot(snap: ContextDocumentSnapshot, sessionId: string): MirrorSnapshot;
