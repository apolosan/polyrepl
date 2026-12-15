import type { LLMBackend } from "./backend.js";
import { type Rlm } from "./llm-query.js";
export interface HostCtxLike {
    modelRegistry?: unknown;
    model?: unknown;
    /** Test seam: inject a fake backend without touching the host (RNF-14). */
    _inject?: {
        backend: LLMBackend;
    };
}
export type RlmInstance = Rlm;
export declare function resolveRlmForTurn(ctx: HostCtxLike | undefined): RlmInstance | null;
