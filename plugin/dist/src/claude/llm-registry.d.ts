import type { Model } from "@earendil-works/pi-ai";
import type { HostRegistryLike } from "../rlm/backend.js";
export type Env = Readonly<Record<string, string | undefined>>;
/** The model descriptor handed to the RLM backend (same shape pi's registry uses). */
export declare function claudeCodeModel(env: Env): Model<string>;
/**
 * The sub-LLM registry for the Claude Code host, or null inside a sub-LLM child
 * (POLYREPL_SUBLLM=1) so a narrative can never recurse into another narrative.
 */
export declare function createClaudeCodeRegistry(opts?: {
    env?: Env;
    claudeBin?: string;
}): HostRegistryLike | null;
export interface ResolvedSubLlm {
    registry: HostRegistryLike;
    model: Model<string>;
    source: "pi";
}
/** Where pi's runtime may live: explicit override, normal resolution, pi's managed install. */
export declare function piModuleCandidates(env: Env, home: string): string[];
/** pi's registry + default model, or null (pi absent, unconfigured, or opted out). */
export declare function resolvePiSubLlm(opts: {
    env?: Env;
    cwd: string;
    home?: string;
    importModule?: (spec: string) => Promise<unknown>;
}): Promise<ResolvedSubLlm | null>;
