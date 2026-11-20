// One identity resolver shared by CLM hooks, tools, annotations and status surfaces.
import { resolveSessionId, type HostSessionContext } from '../repl/learning-telemetry.js';

export interface ClmSessionContext extends HostSessionContext {
  sessionManager?: { getSessionId?: () => unknown } | null;
}

let activeSessionId: string | undefined;

/** Resolve the host's real session ID where available; keep CLI fallback deterministic. */
export function resolveClmSessionId(
  ctx?: ClmSessionContext | null,
  explicitSessionId?: unknown,
): string {
  const override = process.env.POLYREPL_SESSION_ID?.trim();
  if (override) {
    activeSessionId = override;
    return override;
  }
  if (typeof explicitSessionId === 'string' && explicitSessionId.trim()) {
    activeSessionId = explicitSessionId.trim();
    return activeSessionId;
  }
  const resolved = resolveSessionId(ctx, process.pid);
  if (resolved.source === 'host') {
    activeSessionId = resolved.session;
    return resolved.session;
  }
  // UI/status code does not always receive ExtensionContext. Reuse the identity
  // already resolved by this process's session lifecycle rather than splitting state.
  if (activeSessionId) return activeSessionId;
  return resolved.session;
}

export function resetClmSessionIdentityForTests(): void {
  activeSessionId = undefined;
}

// RF-CLM-STD-10: one annotation id/session implementation (here to keep the static graph small, RF-WASM-01).

export function makeClmAnnotationId(): string {
  return "a-" + Math.random().toString(36).slice(2, 10) + "-" + Date.now().toString(36);
}

export function resolveClmAnnotationSession(
  ctx?: ClmSessionContext | null,
  explicitSessionId?: unknown,
): string {
  return resolveClmSessionId(ctx, explicitSessionId);
}
