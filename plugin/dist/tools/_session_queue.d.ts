/**
 * RF-QA-04..08 + RNF-QA-04..06 + P-01/P-05/P-06/P-12/P-22/P-23:
 * serializeSession gates concurrent polyreplTool.execute invocations by projectRoot.
 */
type AbortSignal = any;
export interface SerializeSessionOptions {
    signal?: AbortSignal;
    /** Default 30000 ms (P-05). */
    timeoutMs?: number;
    /**
     * RF-NARR-ACCT-02: observes how long the call waited for the queue. The wait
     * happens BEFORE the turn's own clock starts, so without it a caller can
     * observe a turn far longer than its ceiling with every invariant green.
     */
    onQueueWait?: (waitMs: number) => void;
}
export declare function getSessionQueueDepth(root: string): number;
export declare function getSessionQueueWaitMs(root: string): number;
export declare function resetSessionQueueForTests(): void;
export declare function serializeSession<T>(root: string, fn: () => Promise<T>, opts?: SerializeSessionOptions): Promise<T>;
export {};
