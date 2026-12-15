export interface ClmIndexEntry {
    role: "assistant";
    text: string;
    /** Diagnostic only: "polyrepl" | "pi-clm" | "claude". Never used to resolve the entry. */
    source: string;
}
export declare function indexFilePath(projectRoot: string): string;
export declare function readIndexEntry(projectRoot: string, sessionId: string): ClmIndexEntry | undefined;
export declare function writeIndexEntry(projectRoot: string, sessionId: string, entry: ClmIndexEntry): void;
