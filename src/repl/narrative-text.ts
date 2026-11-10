// RF-220: ONE place that decides whether a sub-LLM answer is really TEXT.
//
// When the narrative sub-LLM runs in reasoning-only mode the provider returns
// `content: null` and the reasoning reaches us through extractAssistantText,
// prefixed with THINKING_ONLY_MARKER. That deliberation is NOT the answer: it
// echoes the prompt ("We need answer in Portuguese BR, ...") and it must never
// become a [SITUATION]/[CONTEXT]/[REFLECTION] body.
//
// The marker is owned by src/rlm/backend.ts (single source of truth); this module
// is the narrative-side policy so the three generators cannot drift apart.
import { THINKING_ONLY_MARKER } from "../rlm/backend.js";

/** True when the body is the reasoning-only fallback, not an answer. */
export function isReasoningOnlyNarrative(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return String(raw).trimStart().startsWith(THINKING_ONLY_MARKER);
}

/** The usable body: the raw answer, or "" when it is reasoning-only. */
export function narrativeBody(raw: string | undefined | null): string {
  if (!raw) return "";
  const text = String(raw);
  return isReasoningOnlyNarrative(text) ? "" : text;
}
