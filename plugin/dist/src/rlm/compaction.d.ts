export declare function compactionRatio(originalChars: number, summaryChars: number): number;
export interface CompactResult {
    eraPath: string;
    summary: string;
}
export declare function compactEra(workingSet: string, opts: {
    llmQuery: (prompt: string) => Promise<string>;
    erasDir: string;
    now?: () => string;
}): Promise<CompactResult>;
