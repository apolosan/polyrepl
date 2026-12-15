export interface ChannelTokenCompareOptions {
    /** Injectable comparison (tests). Receives two fixed-length digests. */
    compare?: (a: Buffer, b: Buffer) => boolean;
}
/**
 * Returns true only when `a` and `b` are non-empty strings denoting the same
 * token. Never throws; absent/empty inputs are rejected before any comparison.
 */
export declare function channelTokensMatch(a: unknown, b: unknown, opts?: ChannelTokenCompareOptions): boolean;
