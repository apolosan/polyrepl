export interface GrepHit {
    lineNumber: number;
    offset: number;
    line: string;
}
export interface CtxSlice {
    index: number;
    offset: number;
    text: string;
}
export interface CtxStore {
    set(name: string, value: string): void;
    has(name: string): boolean;
    get(name: string): string;
    /** Initial slice of up to maxBytes. */
    peek(name: string, maxBytes: number): string;
    /** Lines matching the pattern, with lineNumber/offset — without dumping the doc. */
    grep(name: string, pattern: RegExp): GrepHit[];
    /** Splits into n balanced slices whose concatenation reconstructs the original. */
    partition(name: string, n: number): CtxSlice[];
}
export declare function createCtxStore(): CtxStore;
