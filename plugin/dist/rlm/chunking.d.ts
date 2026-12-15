export interface Chunk {
    index: number;
    /** The chunk's offset in the original text (chars). */
    offset: number;
    text: string;
}
export type ChunkStrategy = (text: string) => Chunk[];
/** RF-17: fatia em blocos de n linhas (separador \\n preservado nos offsets). */
export declare function byLines(n: number): ChunkStrategy;
/**
 * RF-17: slice by an approximate token budget (the chars/4 heuristic,
 * documented in plan M2 — determinism matters more than precision).
 */
export declare function byTokens(nTokens: number): ChunkStrategy;
/** RF-17: slice by a literal separator (the separator is consumed). */
export declare function bySeparator(sep: string): ChunkStrategy;
/** RF-17: slice where each chunk starts at a pattern occurrence. */
export declare function byRegex(pattern: RegExp): ChunkStrategy;
/** RF-17: decorator — each chunk k>=1 starts with the last `overlap` chars of the previous one. */
export declare function withOverlap(base: ChunkStrategy, overlapChars: number): ChunkStrategy;
