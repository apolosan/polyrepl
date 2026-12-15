/** Abort as soon as ANY of the given signals aborts (undefined entries ignored). */
export declare function anySignal(signals: Array<AbortSignal | undefined>): AbortSignal | undefined;
