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
