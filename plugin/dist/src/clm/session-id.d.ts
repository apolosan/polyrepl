import { type HostSessionContext } from '../repl/learning-telemetry.js';
export interface ClmSessionContext extends HostSessionContext {
    sessionManager?: {
        getSessionId?: () => unknown;
    } | null;
}
/** Resolve the host's real session ID where available; keep CLI fallback deterministic. */
export declare function resolveClmSessionId(ctx?: ClmSessionContext | null, explicitSessionId?: unknown): string;
export declare function resetClmSessionIdentityForTests(): void;
export declare function makeClmAnnotationId(): string;
export declare function resolveClmAnnotationSession(ctx?: ClmSessionContext | null, explicitSessionId?: unknown): string;
