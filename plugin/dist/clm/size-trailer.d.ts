export declare const MAX_BLOCK_BYTES = 50000;
export declare const MAX_BLOCK_LINES = 2000;
export interface TrailerMetrics {
    blockBytes: number;
    totalBytes: number;
    blockLines: number;
    totalLines: number;
}
export declare function needsTrailer(block: {
    body: string;
}): boolean;
export declare function formatTrailer(m: TrailerMetrics): string;
export declare function annotateBlockIfOversize<T extends {
    body: string;
}>(block: T): T;
