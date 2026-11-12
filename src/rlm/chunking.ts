// M2/M5 — RF-17: pure chunking strategies (Strategy pattern, plan §3).
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Contracts: deterministic (same input => the same boundaries), and the
// offsets are reconstructible by concatenating the texts.
//
// RF-WASM-01: the strategy also exists in the WASM core
// (`crates/polyrepl-core/src/chunking.rs`). When the core is warm, the
// TypeScript implementation below delegates to it; it remains the
// EXECUTABLE SPECIFICATION and the fallback (RF-WASM-06).
import { chunkByTokensViaCoreSync } from "../wasm/sync-ops.js";
export interface Chunk {
  index: number;
  /** The chunk's offset in the original text (chars). */
  offset: number;
  text: string;
}

export type ChunkStrategy = (text: string) => Chunk[];

const finalize = (parts: string[]): Chunk[] => {
  const out: Chunk[] = [];
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.push({ index: i, offset: off, text: parts[i]! });
    off += parts[i]!.length;
  }
  return out;
};

/** RF-17: fatia em blocos de n linhas (separador \\n preservado nos offsets). */
export function byLines(n: number): ChunkStrategy {
  return (text: string): Chunk[] => {
    if (text === "") return [{ index: 0, offset: 0, text: "" }];
    const lines = text.split("\n");
    const parts: string[] = [];
    for (let i = 0; i < lines.length; i += n) {
      parts.push(lines.slice(i, i + n).join("\n") + (i + n < lines.length ? "\n" : ""));
    }
    return finalize(parts);
  };
}

/**
 * RF-17: slice by an approximate token budget (the chars/4 heuristic,
 * documented in plan M2 — determinism matters more than precision).
 */
export function byTokens(nTokens: number): ChunkStrategy {
  const size = Math.max(1, nTokens * 4);
  return (text: string): Chunk[] => {
    if (text === "") return [{ index: 0, offset: 0, text: "" }];
    // RF-WASM-01: o core WebAssembly e dono do corte quando esta quente.
    const viaCore = chunkByTokensViaCoreSync(text, nTokens);
    if (viaCore !== null) return viaCore as Chunk[];
    const parts: string[] = [];
    for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
    return finalize(parts);
  };
}

/** RF-17: slice by a literal separator (the separator is consumed). */
export function bySeparator(sep: string): ChunkStrategy {
  return (text: string): Chunk[] => {
    if (text === "") return [{ index: 0, offset: 0, text: "" }];
    return finalize(text.split(sep));
  };
}

/** RF-17: slice where each chunk starts at a pattern occurrence. */
export function byRegex(pattern: RegExp): ChunkStrategy {
  return (text: string): Chunk[] => {
    if (text === "") return [{ index: 0, offset: 0, text: "" }];
    const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
    const bounds: number[] = [];
    for (const m of text.matchAll(re)) bounds.push(m.index);
    if (bounds.length === 0) return [{ index: 0, offset: 0, text }];
    const parts: string[] = [];
    for (let i = 0; i < bounds.length; i++) {
      parts.push(text.slice(bounds[i]!, i + 1 < bounds.length ? bounds[i + 1]! : text.length));
    }
    if (bounds[0]! > 0) parts.unshift(text.slice(0, bounds[0]!));
    return finalize(parts.filter((p) => p.length > 0 || parts.length === 1));
  };
}

/** RF-17: decorator — each chunk k>=1 starts with the last `overlap` chars of the previous one. */
export function withOverlap(base: ChunkStrategy, overlapChars: number): ChunkStrategy {
  return (text: string): Chunk[] => {
    const chunks = base(text);
    if (chunks.length <= 1 || overlapChars <= 0) return chunks;
    return chunks.map((c, i) =>
      i === 0
        ? c
        : { ...c, text: chunks[i - 1]!.text.slice(-overlapChars) + c.text },
    );
  };
}
