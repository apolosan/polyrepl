// src/clm/annotation-identity.ts
// RF-CLM-STD-10: one implementation of annotation id generation and session
// identity. Previously copied into annotation-commands and live_context_annotate.
import { resolveClmSessionId, type ClmSessionContext } from "./session-id.js";

export function makeClmAnnotationId(): string {
  return "a-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

export function resolveClmAnnotationSession(
  ctx?: ClmSessionContext | null,
  explicitSessionId?: unknown,
): string {
  return resolveClmSessionId(ctx, explicitSessionId);
}
