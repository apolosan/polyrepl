import { createRlm } from "./llm-query.js";
export function resolveRlmForTurn(ctx) {
    if (process.env.LUAREPL_RLM === "0")
        return null;
    if (!ctx || !ctx.modelRegistry || !ctx.model)
        return null;
    const opts = {
        // the real backend joins at the tool's assembly point (createHostRegistryBackend);
        // here we accept an externally resolved backend to keep this module pure.
        backend: (ctx._inject?.backend ?? null),
        budget: {},
        onEvent: undefined,
    };
    return createRlm(opts);
}
