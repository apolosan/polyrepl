// M2 (=M5) — RF-18: primitivos JIT sobre strings grandes no REPL.
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Print-gating: peek/grep/partition devolvem FATIAS/metadata, nunca o corpo.
class CtxVarNotFoundError extends Error {
  constructor(name: string) {
    super(`CTX_VAR_NOT_FOUND: ${name}`);
    this.name = "CtxVarNotFoundError";
  }
}

export interface GrepHit {
  lineNumber: number; // 1-based
  offset: number; // char offset da linha no doc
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

export function createCtxStore(): CtxStore {
  const vars = new Map<string, string>();
  const requireVar = (name: string): string => {
    const v = vars.get(name);
    if (v === undefined) throw new CtxVarNotFoundError(name);
    return v;
  };
  return {
    set: (name, value) => void vars.set(name, String(value)),
    has: (name) => vars.has(name),
    get: requireVar,
    peek: (name, maxBytes) => requireVar(name).slice(0, Math.max(0, maxBytes)),
    grep: (name, pattern) => {
      const value = requireVar(name);
      const hits: GrepHit[] = [];
      let offset = 0;
      let lineNumber = 0;
      for (const line of value.split("\n")) {
        lineNumber++;
        if (pattern.test(line)) hits.push({ lineNumber, offset, line });
        offset += line.length + 1;
      }
      return hits;
    },
    partition: (name, n) => {
      const value = requireVar(name);
      const count = Math.max(1, Math.floor(n));
      const size = Math.ceil(value.length / count);
      const out: CtxSlice[] = [];
      for (let i = 0, k = 0; i < value.length || (i === 0 && value.length === 0); i += size, k++) {
        out.push({ index: k, offset: i, text: value.slice(i, i + size) });
        if (value.length === 0) break;
      }
      return out;
    },
  };
}
