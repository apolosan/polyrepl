export type LiveContextMessage = {
    role: string;
    content?: unknown;
    timestamp?: number;
    [key: string]: unknown;
};
export interface DocumentBlock {
    index: number;
    id: string;
    role: string;
    protected: boolean;
    header: string;
    body: string;
    source: LiveContextMessage;
}
export interface ContextDocumentSnapshot {
    version: 1;
    revision: number;
    baselineDigest: string;
    documentId: string;
    stableDocument?: boolean;
    text: string;
    messages: LiveContextMessage[];
    blocks: DocumentBlock[];
}
export declare function isLiveContextMessage(v: unknown): v is LiveContextMessage;
export declare function isDocumentBlock(v: unknown): v is DocumentBlock;
