export interface TurnOk {
    ok: true;
    output: string;
    returns: string[];
}
export interface TurnErr {
    ok: false;
    error: string;
    output: string;
}
export type TurnResult = TurnOk | TurnErr;
/** Structural shape of truncateHead (pi-coding-agent) result. */
export interface TruncationShape {
    truncated: boolean;
    content: string;
    totalLines?: number;
    outputLines?: number;
    totalBytes?: number;
    outputBytes?: number;
}
/**
 * Returns the annotation line when truncation occurred; null otherwise.
 * Format follows pi's official doc ([Output truncated: N of M lines ...]).
 */
export declare function annotateTruncation(truncation: TruncationShape | null, fullPath?: string): string | null;
export declare function buildToolText(result: TurnResult, truncation: TruncationShape | null, fullPath?: string): string;
