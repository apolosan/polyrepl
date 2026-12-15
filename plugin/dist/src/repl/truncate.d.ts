/** The result shape — identical to pi's `TruncationResult`. */
export interface TruncationResult {
    content: string;
    truncated: boolean;
    truncatedBy: "lines" | "bytes" | null;
    totalLines: number;
    totalBytes: number;
    outputLines: number;
    outputBytes: number;
    lastLinePartial: boolean;
    firstLineExceedsLimit: boolean;
    maxLines: number;
    maxBytes: number;
}
/** pi's default limits (RF-04): 2000 lines / 50KB. */
export declare const DEFAULT_MAX_LINES = 2000;
export declare const DEFAULT_MAX_BYTES: number;
/** UTF-8 byte length — the unit pi's truncation counts in. */
export declare function byteLength(text: string): number;
/**
 * Truncate content from the head (keep the first N lines/bytes).
 *
 * Never returns partial lines. If the first line alone exceeds the byte
 * limit, the content is empty and `firstLineExceedsLimit` is true.
 */
export declare function truncateHead(content: string, options?: {
    maxLines?: number;
    maxBytes?: number;
}): TruncationResult;
