// src/tools/host-llm-call.ts
//
// D36 / RF-HOSTCALL-01..07: the script-side `llm_query` / `rlm_query` host call
// shared by the Lua, Python and JS tools. The aggregate host-call budget is
// ENFORCED here, not only sent as the provider's `timeoutMs` hint: a provider
// that ignores its timeout (or its abort signal) can no longer hold the turn
// past the budget. Timeout pattern; the provider's own errors keep their cause.
import { anySignal } from "../repl/abort-signals.js";
import { hostCallBudgetMs } from "../repl/narrative-deadline.js";
const realSetTimeout = (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
};
const realClearTimeout = (handle) => clearTimeout(handle);
export function runHostLlmCall(rlm, prompt, opts) {
    const now = opts.now ?? Date.now;
    const setTimeoutFn = opts.setTimeoutFn ?? realSetTimeout;
    const clearTimeoutFn = opts.clearTimeoutFn ?? realClearTimeout;
    const hostBudgetMs = hostCallBudgetMs(now() - opts.turnEntryMs);
    if (hostBudgetMs <= 0) {
        return Promise.reject(new Error("HOST_CALL llm_query budget exhausted for this turn (aggregate host-call budget spent)"));
    }
    if (opts.signal?.aborted === true) {
        return Promise.reject(new Error("HOST_CALL llm_query aborted before the provider call (turn cancelled)"));
    }
    const budgetCtl = new AbortController();
    const signal = anySignal([opts.signal, budgetCtl.signal]);
    return new Promise((resolve, reject) => {
        let settled = false;
        const handle = setTimeoutFn(() => {
            if (settled)
                return;
            settled = true;
            reject(new Error(`HOST_CALL llm_query exceeded the aggregate host-call budget (${hostBudgetMs} ms, host-enforced)`));
            budgetCtl.abort();
        }, hostBudgetMs);
        const finish = (fn) => {
            if (settled)
                return;
            settled = true;
            clearTimeoutFn(handle);
            fn();
        };
        let call;
        try {
            call = rlm.llmQuery(prompt, { ...(signal !== undefined ? { signal } : {}), timeoutMs: hostBudgetMs });
        }
        catch (err) {
            finish(() => reject(err));
            return;
        }
        call.then((text) => finish(() => resolve(text)), (err) => finish(() => reject(err)));
    });
}
