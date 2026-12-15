/** Options mirror fs.rmSync; the defaults carry the suite-wide retry policy. */
export interface RmrfOptions {
    recursive?: boolean;
    force?: boolean;
    maxRetries?: number;
    retryDelay?: number;
}
export declare function rmrf(path: string, opts?: RmrfOptions): void;
