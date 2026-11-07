// M2/M5 — RF-17: estratégias puras de chunking (padrão Strategy, plano §3).
// Contratos: determinísticas (mesmo input => mesmas fronteiras), offsets
// reconstruíveis por concatenação dos texts.
//
// RF-WASM-01: a estrategia tambem existe no core WebAssembly
// (`crates/polyrepl-core/src/chunking.rs`). Quando o core esta quente, a
// implementacao TypeScript abaixo delega para ele; ela permanece a
// ESPECIFICACAO executavel e o fallback (RF-WASM-06).
import { chunkByTokensViaCoreSync } from "../wasm/sync-ops.js";
export interface Chunk {
  index: number;
  /** offset do chunk no texto original (chars). */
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
 * RF-17: fatia por orçamento aproximado de tokens (heurística chars/4,
 * documentada no plano M2 — determinismo importa mais que precisão).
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

/** RF-17: fatia por separador literal (o separador é consumido). */
export function bySeparator(sep: string): ChunkStrategy {
  return (text: string): Chunk[] => {
    if (text === "") return [{ index: 0, offset: 0, text: "" }];
    return finalize(text.split(sep));
  };
}

/** RF-17: fatia onde cada bloco começa em uma ocorrência do padrão. */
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

/** RF-17: decorador — cada chunk k>=1 começa com os últimos `overlap` chars do anterior. */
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
