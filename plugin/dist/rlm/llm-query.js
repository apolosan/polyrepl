import { redact } from "./redact.js";
// RF-IO-07/08/09/10: locale directive overlay (Decorator) + mismatch detector
// (Pure Function). Applied at the RLM choke-point so EVERY sub-LLM call
// receives the directive and every response is checked against the expected
// locale. See src/i18n/prompts.ts for the contract.
import { isLocaleMatch, withLocaleDirective } from "../i18n/prompts.js";
import { t, recallLocale } from "../i18n/index.js";
/** Deterministic chars/4 estimate (precision is not the goal; documented in plan M2). */
const estimateTokens = (s) => Math.ceil(s.length / 4);
class BudgetExceededError extends Error {
    constructor(limit) {
        super(`BUDGET_EXCEEDED: limite de ${limit} sub-chamadas por turno atingido`);
        this.name = "BudgetExceededError";
    }
}
class DepthExceededError extends Error {
    constructor(depth, limit) {
        super(`RLM_DEPTH_EXCEEDED: depth=${depth} excede max_depth=${limit}`);
        this.name = "DepthExceededError";
    }
}
export function createRlm(opts) {
    const maxSubcalls = opts.budget.max_subcalls_per_turn ?? 16;
    const maxDepth = opts.budget.max_depth ?? 1;
    // Hard cap of 8 (RNF-11), even when configured above.
    const maxConcurrent = Math.min(opts.budget.max_concurrent ?? 4, 8);
    let budget = { subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 };
    let counter = 0;
    // RF-SUBP2-04: guard against mid-turn resetBudget() bypassing the per-turn cap.
    let inflight = 0;
    // M1: the journal-level defaults (model/session) of this RLM.
    const defaultModel = opts.model;
    const defaultSession = opts.session;
    /**
     * Executa uma sub-chamada com budget + journal. Falhas propagam (RNF-16).
     *
     * RF-IO-07/08/09/10: locale overlay applied here as the SINGLE choke point.
     *   - The prompt sent to the backend is `withLocaleDirective(original, locale)`.
     *   - The returned text is checked via `isLocaleMatch(text, locale)`; on a
     *     mismatch, the locale.mismatchNotice (in the active locale) is appended.
     *   - The locale is resolved as `callOpts?.locale ?? recallLocale()`. The
     *     journal still records the ORIGINAL prompt size (the directive is a
     *     fixed-overhead decoration, RNF-IO-01).
     *   - On backend error, neither directive nor mismatch logic runs — the
     *     error propagates verbatim (no notice leaking into the error message).
     */
    async function run(prompt, callOpts) {
        if (budget.subcalls >= maxSubcalls)
            throw new BudgetExceededError(maxSubcalls);
        inflight++;
        const id = `sub-${++counter}`;
        const tokensInEst = estimateTokens(prompt);
        budget.subcalls++;
        budget.tokens_in_est += tokensInEst;
        const startedAt = Date.now();
        // RF-NARR-ACCT-01: capture the provider's own accounting of this call.
        // The caller's observer is chained, never replaced, and a throwing
        // observer can never break the call.
        const callerObserver = callOpts?.onResponse;
        let meta;
        let firstOnResponseMs;
        const effectiveOpts = {
            ...callOpts,
            onResponse: (m) => {
                if (firstOnResponseMs === undefined)
                    firstOnResponseMs = Date.now();
                meta = m;
                try {
                    callerObserver?.(m);
                }
                catch {
                    /* an observer never breaks the call */
                }
            },
        };
        const rung = callOpts?.rung;
        const phase = callOpts?.phase;
        // M1/M3: WHO is calling — the per-call override wins over the RLM default.
        const perCallModel = callOpts?.model;
        const model = perCallModel ?? defaultModel;
        const session = callOpts?.sessionId ?? defaultSession;
        const turnId = callOpts?.turnId;
        const gateWaitMs = callOpts?.gateWaitMs;
        opts.onEvent?.({
            type: "sub_llm_start",
            subcallId: id,
            ...(rung !== undefined ? { rung } : {}),
            ...(phase !== undefined ? { phase } : {}),
            ...(model !== undefined ? { model } : {}),
            ...(session !== undefined ? { session } : {}),
            ...(turnId !== undefined ? { turnId } : {}),
        });
        // RF-IO-09: resolve locale for this call (per-call override > active UI locale).
        const locale = callOpts?.locale ?? recallLocale();
        // RF-IO-07/08: prepend the locale directive to the prompt sent to the backend.
        const localizedPrompt = withLocaleDirective(prompt, locale);
        // M4: the provider-side clock starts at the backend call.
        const providerStartTs = Date.now();
        try {
            let out = await opts.backend.complete(localizedPrompt, effectiveOpts);
            // RF-IO-10: post-check the response; append the mismatch notice if needed.
            if (!isLocaleMatch(out, locale)) {
                const notice = t("locale.mismatchNotice", undefined, locale);
                out = `${out}\n\n${notice}`;
            }
            const tokensOutEst = estimateTokens(out);
            budget.tokens_out_est += tokensOutEst;
            // M3: the END model falls back to the provider's own meta when neither
            // the caller nor the RLM named one.
            // The END event names the model that actually served the call: the
            // per-call override when given, otherwise the provider's own meta.
            const endModel = perCallModel ?? meta?.model;
            opts.onEvent?.({
                type: "sub_llm_end",
                subcallId: id,
                durationMs: Date.now() - startedAt,
                tokensInEst,
                tokensOutEst,
                ...(meta?.stopReason !== undefined ? { stopReason: meta.stopReason } : {}),
                ...(meta?.usage !== undefined ? { usage: meta.usage } : {}),
                ...(meta?.options !== undefined ? { options: meta.options } : {}),
                ...(rung !== undefined ? { rung } : {}),
                ...(phase !== undefined ? { phase } : {}),
                ...(endModel !== undefined ? { model: endModel } : {}),
                ...(session !== undefined ? { session } : {}),
                ...(turnId !== undefined ? { turnId } : {}),
                ...(gateWaitMs !== undefined ? { gateWaitMs } : {}),
                ...(providerStartTs !== undefined ? { providerStartTs } : {}),
                // M4: ttfbMs is measured at the FIRST onResponse, only when it fired.
                ...(providerStartTs !== undefined && firstOnResponseMs !== undefined
                    ? { ttfbMs: firstOnResponseMs - providerStartTs }
                    : {}),
            });
            return out;
        }
        catch (err) {
            opts.onEvent?.({
                type: "sub_llm_error",
                subcallId: id,
                durationMs: Date.now() - startedAt,
                error: redact(String(err)),
                ...(rung !== undefined ? { rung } : {}),
                ...(phase !== undefined ? { phase } : {}),
                ...(model !== undefined ? { model } : {}),
                ...(session !== undefined ? { session } : {}),
                ...(turnId !== undefined ? { turnId } : {}),
            });
            throw err;
        }
        finally {
            inflight = Math.max(0, inflight - 1);
        }
    }
    /** RF-13: sub-chamada simples. */
    async function llmQuery(prompt, callOpts) {
        return run(prompt, callOpts);
    }
    /** RF-14: fan-out with a concurrency pool; an individual failure never kills the batch. */
    async function llmQueryBatched(prompts, callOpts) {
        const results = new Array(prompts.length);
        let next = 0;
        const worker = async () => {
            for (;;) {
                const i = next++;
                if (i >= prompts.length)
                    return;
                try {
                    results[i] = { ok: true, value: await run(prompts[i], callOpts) };
                }
                catch (err) {
                    results[i] = { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(maxConcurrent, prompts.length) }, () => worker()));
        return results;
    }
    /** RF-15: chamada recursiva com cap de profundidade verificado ANTES da rede. */
    async function rlmQuery(query, ctx, callOpts) {
        const depth = callOpts?._depth ?? 1;
        if (depth > maxDepth)
            throw new DepthExceededError(depth, maxDepth);
        const prompt = `${query}\n\n<context>\n${ctx}\n</context>`;
        return run(prompt, callOpts);
    }
    return {
        llmQuery,
        llmQueryBatched,
        rlmQuery,
        getBudget: () => ({ ...budget }),
        resetBudget: () => {
            // RF-SUBP2-04: never allow resetting the counter while a sub-LLM call is
            // in flight (mid-turn bypass of max_subcalls_per_turn).
            if (inflight > 0) {
                throw new Error("RESET_BUDGET_BLOCKED: cannot reset budget during an in-flight sub-LLM call");
            }
            budget = { subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 };
        },
    };
}
