// M1 — núcleo PTC do RLM: llm_query / llm_query_batched / rlm_query
// Padrões (plano §3): Gateway sobre LLMBackend; Parallelization com allSettled;
// Event-sourcing leve via onEvent -> journal (RF-26). Budget/caps: RF-15/RF-16.
import type { CompleteOptions, LLMBackend } from "./backend.js";
import { redact } from "./redact.js";
// RF-IO-07/08/09/10: locale directive overlay (Decorator) + mismatch detector
// (Pure Function). Applied at the RLM choke-point so EVERY sub-LLM call
// receives the directive and every response is checked against the expected
// locale. See src/i18n/prompts.ts for the contract.
import { isLocaleMatch, withLocaleDirective } from "../i18n/prompts.js";
import { t, recallLocale, type LocaleId } from "../i18n/index.js";

export interface SubLlmEvent {
  type: "sub_llm_start" | "sub_llm_end" | "sub_llm_error";
  subcallId: string;
  durationMs?: number;
  tokensInEst?: number;
  tokensOutEst?: number;
  error?: string;
}

export interface RlmBudgetOptions {
  /** RF-16: máximo de sub-chamadas por turno (default 16). */
  max_subcalls_per_turn?: number;
  /** RF-15: profundidade máxima de recursão (default 1). */
  max_depth?: number;
  /** RF-14/RNF-11: fan-out paralelo máximo (default 4, teto 8). */
  max_concurrent?: number;
}

export interface BudgetState {
  subcalls: number;
  tokens_in_est: number;
  tokens_out_est: number;
}

/** Estimativa determinística chars/4 (precisão não é objetivo; documentado no plano M2). */
const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

export class BudgetExceededError extends Error {
  constructor(limit: number) {
    super(`BUDGET_EXCEEDED: limite de ${limit} sub-chamadas por turno atingido`);
    this.name = "BudgetExceededError";
  }
}

export class DepthExceededError extends Error {
  constructor(depth: number, limit: number) {
    super(`RLM_DEPTH_EXCEEDED: depth=${depth} excede max_depth=${limit}`);
    this.name = "DepthExceededError";
  }
}

export type BatchResult =
  | { ok: true; value: string }
  | { ok: false; error: Error };

export interface CreateRlmOptions {
  backend: LLMBackend;
  budget: RlmBudgetOptions;
  /** Observador do journal (RF-26); texto NUNCA cru — só metadados redigidos. */
  onEvent?: (e: SubLlmEvent) => void;
}

export function createRlm(opts: CreateRlmOptions) {
  const maxSubcalls = opts.budget.max_subcalls_per_turn ?? 16;
  const maxDepth = opts.budget.max_depth ?? 1;
  // Teto duro de 8 (RNF-11), mesmo se configurado acima.
  const maxConcurrent = Math.min(opts.budget.max_concurrent ?? 4, 8);
  let budget: BudgetState = { subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 };
  let counter = 0;
  // RF-SUBP2-04: guard against mid-turn resetBudget() bypassing the per-turn cap.
  let inflight = 0;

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
  async function run(prompt: string, callOpts?: CompleteOptions): Promise<string> {
    if (budget.subcalls >= maxSubcalls) throw new BudgetExceededError(maxSubcalls);
    inflight++;
    const id = `sub-${++counter}`;
    const tokensInEst = estimateTokens(prompt);
    budget.subcalls++;
    budget.tokens_in_est += tokensInEst;
    const startedAt = Date.now();
    opts.onEvent?.({ type: "sub_llm_start", subcallId: id });
    // RF-IO-09: resolve locale for this call (per-call override > active UI locale).
    const locale: LocaleId = (callOpts?.locale as LocaleId | undefined) ?? recallLocale();
    // RF-IO-07/08: prepend the locale directive to the prompt sent to the backend.
    const localizedPrompt = withLocaleDirective(prompt, locale);
    try {
      let out = await opts.backend.complete(localizedPrompt, callOpts);
      // RF-IO-10: post-check the response; append the mismatch notice if needed.
      if (!isLocaleMatch(out, locale)) {
        const notice = t("locale.mismatchNotice", undefined, locale);
        out = `${out}\n\n${notice}`;
      }
      const tokensOutEst = estimateTokens(out);
      budget.tokens_out_est += tokensOutEst;
      opts.onEvent?.({
        type: "sub_llm_end",
        subcallId: id,
        durationMs: Date.now() - startedAt,
        tokensInEst,
        tokensOutEst,
      });
      return out;
    } catch (err) {
      opts.onEvent?.({
        type: "sub_llm_error",
        subcallId: id,
        durationMs: Date.now() - startedAt,
        error: redact(String(err)),
      });
      throw err;
    } finally {
      inflight = Math.max(0, inflight - 1);
    }
  }

  /** RF-13: sub-chamada simples. */
  async function llmQuery(prompt: string, callOpts?: CompleteOptions): Promise<string> {
    return run(prompt, callOpts);
  }

  /** RF-14: fan-out com pool de concorrência; falha individual não derruba o batch. */
  async function llmQueryBatched(
    prompts: readonly string[],
    callOpts?: CompleteOptions,
  ): Promise<BatchResult[]> {
    const results: BatchResult[] = new Array(prompts.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = next++;
        if (i >= prompts.length) return;
        try {
          results[i] = { ok: true, value: await run(prompts[i]!, callOpts) };
        } catch (err) {
          results[i] = { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(maxConcurrent, prompts.length) }, () => worker()),
    );
    return results;
  }

  /** RF-15: chamada recursiva com cap de profundidade verificado ANTES da rede. */
  async function rlmQuery(
    query: string,
    ctx: string,
    callOpts?: CompleteOptions & { _depth?: number },
  ): Promise<string> {
    const depth = callOpts?._depth ?? 1;
    if (depth > maxDepth) throw new DepthExceededError(depth, maxDepth);
    const prompt = `${query}\n\n<context>\n${ctx}\n</context>`;
    return run(prompt, callOpts);
  }

  return {
    llmQuery,
    llmQueryBatched,
    rlmQuery,
    getBudget: (): Readonly<BudgetState> => ({ ...budget }),
    resetBudget: (): void => {
      // RF-SUBP2-04: never allow resetting the counter while a sub-LLM call is
      // in flight (mid-turn bypass of max_subcalls_per_turn).
      if (inflight > 0) {
        throw new Error("RESET_BUDGET_BLOCKED: cannot reset budget during an in-flight sub-LLM call");
      }
      budget = { subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 };
    },
  };
}

export type Rlm = ReturnType<typeof createRlm>;
