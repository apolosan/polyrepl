// RNF-12: redator de secrets para logs/journal de sub-LLM (default-on).
// Determinístico: mesma entrada => mesma saída (sem salt, sem aleatoriedade).
//
// Parity with src/python/helpers/jev_redact.py (13 patterns: 6 credentials + 7 PII).
// The TS-side keeps one extra pattern (sk-) for backward compat with
// tests/unit/rlm/redaction-wire.test.ts. Credit cards are redacted only when
// they pass Luhn validation, matching the Python implementation.
// Keep this list in sync with the Python side — see tests/unit/rlm/redact-parity.test.ts.

const PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // Original TS pattern (kept for backward compat)
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-[REDACTED]"],
  // Credentials (from Python jev_redact.py)
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [REDACTED]"],
  [/\b(?:api[_-]?key|apikey)\s*[:=]\s*["']?([A-Za-z0-9_\-]{20,})/gi, "[REDACTED:api_key]"],
  [/\b(?:password|passwd|pwd)\s*[:=]\s*["']?([^\s'"]{4,})/gi, "[REDACTED:password]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED:private_key]"],
  [/(?:~|\/)(?:\.ssh\/|\.ssh\\)[^\s'"]+/g, "[REDACTED:ssh]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED:aws_key]"],
  // PII (from Python jev_redact.py)
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[REDACTED:email]"],
  [/\+\d{1,3}[\s.\-]?\(?\d{1,4}\)?[\s.\-]\(?\d{1,4}\)?[\s.\-]\d{3,9}\b|\(\d{1,4}\)[\s.\-]\(?\d{1,4}\)?[\s.\-]\d{3,9}\b/g, "[REDACTED:phone]"],
  [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[REDACTED:cpf]"],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[REDACTED:ipv4]"],
  [/\b(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:[0-9a-fA-F]{1,4}|::1|fe80::[0-9a-fA-F:]+)\b/g, "[REDACTED:ipv6]"],
  [/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, "[REDACTED:mac]"],
];

function luhnOk(s: string): boolean {
  const digits = s.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let checksum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    checksum += d;
  }
  return checksum % 10 === 0;
}

function redactCreditCards(text: string): string {
  return text.replace(/\b\d[\d\s-]{11,18}\d\b/g, (m) => (luhnOk(m) ? "[REDACTED:cc]" : m));
}

/** Remove padrões de credencial conhecidos do texto antes de logar/journalizar. */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  out = redactCreditCards(out);
  return out;
}
