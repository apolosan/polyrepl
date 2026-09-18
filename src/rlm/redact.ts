// RNF-12: redator de secrets para logs/journal de sub-LLM (default-on).
// Determinístico: mesma entrada => mesma saída (sem salt, sem aleatoriedade).
const PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-[REDACTED]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [REDACTED]"],
];

/** Remove padrões de credencial conhecidos do texto antes de logar/journalizar. */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}


// F.3 (Plan §6 Passo 1.5): citation-check wrapper. When POLYREPL_JEV_CITATION=1 and a
// claim text matches the docs/ or src/ paths, call citationCheck(claim, sources) and
// surface the verification status. Fail-open on JevUnavailable per §11.3.
export interface CitationResult {
  status: "verified" | "partial" | "unverifiable" | "wrong" | "pending";
  confidence: number;
  sourceChunks: number[];
}

export interface CitationCtx {
  /** PYREPL kernel handle for the Jev call (optional; absent = disabled). */
  kernel?: { execute: (code: string) => Promise<unknown> };
}

export async function maybeCitationCheck(
  claim: string,
  sources: string[] = [],
  ctx: CitationCtx = {},
): Promise<CitationResult> {
  // F.3 default-off: no kernel → pending (caller treats as unverified)
  if (!ctx?.kernel || process.env.POLYREPL_JEV_CITATION !== "1") {
    return { status: "pending", confidence: 0, sourceChunks: [] };
  }
  // Heuristic: only check claims touching docs/ or src/
  const touchesProjectFile =
    sources.some((s) => s.startsWith("docs/") || s.startsWith("src/")) ||
    /docs\/|src\//.test(claim);
  if (!touchesProjectFile) {
    return { status: "pending", confidence: 0, sourceChunks: [] };
  }
  try {
    const snippet = `from helpers import jev_citation\nimport json\nprint(json.dumps(jev_citation.verify(${JSON.stringify(claim)}, ${JSON.stringify(sources)})))`;
    const raw = await ctx.kernel.execute(snippet);
    if (typeof raw !== "string") {
      return { status: "pending", confidence: 0, sourceChunks: [] };
    }
    const parsed = JSON.parse(raw) as Partial<CitationResult>;
    return {
      status: (parsed.status as CitationResult["status"]) ?? "pending",
      confidence: Number(parsed.confidence ?? 0),
      sourceChunks: Array.isArray(parsed.sourceChunks) ? parsed.sourceChunks : [],
    };
  } catch {
    return { status: "pending", confidence: 0, sourceChunks: [] }; // F.3 fail-open
  }
}
