import type { DocumentBlock } from "./types.js";
export interface ParsedHeader {
    index: number;
    role: string;
    id: string;
    protected: boolean;
}
export interface IntegrityCheckResult {
    ok: boolean;
    mismatch?: string;
}
export declare function parseBlockHeader(header: string): ParsedHeader | null;
export declare function verifyBlockIntegrity(block: DocumentBlock): IntegrityCheckResult;
export declare function detectBlockMismatches(blocks: DocumentBlock[]): DocumentBlock[];
