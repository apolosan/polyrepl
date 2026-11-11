// src/tools/host-llm-call.ts
//
// D36 / RF-HOSTCALL-01..07: the script-side `llm_query` / `rlm_query` host call
// shared by the Lua, Python and JS tools. The aggregate host-call budget is
// ENFORCED here, not only sent as the provider's `timeoutMs` hint: a provider
// that ignores its timeout (or its abort signal) can no longer hold the turn
// past the budget. Timeout pattern; the provider's own errors keep their cause.

import { anySignal } from "../repl/abort-signals.js";
import { hostCallBudgetMs } from "../repl/narrative-deadline.js";

export interface HostLlmQuery {
  llmQuery: (prompt: string, opts?: { signal?: AbortSignal; timeoutMs?: number }) => Promise<string>;
}

export interface HostLlmCallOptions {
  /** Wall-clock anchor of the turn (the budget is aggregate per turn). */
  turnEntryMs: number;
  /** The turn's own cancellation signal. */
  signal?: AbortSignal;
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

const realSetTimeout = (fn: () => void, ms: number): unknown => {
  const handle = setTimeout(fn, ms) as unknown as { unref?: () => void };
  handle.unref?.();
  return handle;
};
const realClearTimeout = (handle: unknown): void => clearTimeout(handle as ReturnType<typeof setTimeout>);

export function runHostLlmCall(rlm: HostLlmQuery, prompt: string, opts: HostLlmCallOptions): Promise<string> {
  const now = opts.now ?? Date.now;
  const setTimeoutFn = opts.setTimeoutFn ?? realSetTimeout;
  const clearTimeoutFn = opts.clearTimeoutFn ?? realClearTimeout;
  const hostBudgetMs = hostCallBudgetMs(now() - opts.turnEntryMs);
  if (hostBudgetMs <= 0) {
    return Promise.reject(
      new Error("HOST_CALL llm_query budget exhausted for this turn (aggregate host-call budget spent)"),
    );
  }
  if (opts.signal?.aborted === true) {
    return Promise.reject(new Error("HOST_CALL llm_query aborted before the provider call (turn cancelled)"));
  }
  const budgetCtl = new AbortController();
  const signal = anySignal([opts.signal, budgetCtl.signal]);
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const handle = setTimeoutFn(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          `HOST_CALL llm_query exceeded the aggregate host-call budget (${hostBudgetMs} ms, host-enforced)`,
        ),
      );
      budgetCtl.abort();
    }, hostBudgetMs);
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeoutFn(handle);
      fn();
    };
    let call: Promise<string>;
    try {
      call = rlm.llmQuery(prompt, { ...(signal !== undefined ? { signal } : {}), timeoutMs: hostBudgetMs });
    } catch (err) {
      finish(() => reject(err));
      return;
    }
    call.then(
      (text) => finish(() => resolve(text)),
      (err: unknown) => finish(() => reject(err)),
    );
  });
}
