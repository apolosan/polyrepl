// src/clm/redact-body.ts
// F-02 / P-02: bodies exposed to sub-LLMs must be (a) secret-redacted, (b) fence-validated,
// (c) size-capped. Prevents prompt injection via LIVE_CONTEXT.md bodies.

import { redact } from '../rlm/redact.js';

/** Max body size: 50 KB per P-02. */
export const MAX_BODY_BYTES = 50 * 1024;

/** Fence / injection patterns rejected before sub-LLM exposure. */
const FENCE_RE = /\`\`\`|\s<instr>|ignore\s+previous\s+instructions|disregard\s+(?:the\s+)?(?:system|previous|above)/i;

export function isFenceInjection(text: string): boolean {
  return FENCE_RE.test(text);
}

/** Validate a body BEFORE storing it in the mirror or exposing it to a sub-LLM. */
export function validateBodySafety(body: string): { ok: true } | { ok: false; reason: string } {
  if (typeof body !== 'string') return { ok: false, reason: 'body must be a string' };
  const byteLen = Buffer.byteLength(body, 'utf8');
  if (byteLen > MAX_BODY_BYTES) {
    return { ok: false, reason: 'body size ' + byteLen + ' exceeds ' + MAX_BODY_BYTES + ' bytes (P-02 cap)' };
  }
  if (isFenceInjection(body)) {
    return { ok: false, reason: 'body contains fence / instruction-injection payload (F-02)' };
  }
  return { ok: true };
}

/** Apply secret-redaction to a body before exposing to sub-LLMs. */
export function redactBody(body: string): string {
  return redact(body);
}