// M1: decisão de roteamento por turno (Strategy simples).
// Feature flag LUAREPL_RLM=0 desliga injeção de globals (rollback do plano §5-M1).
// Instância é POR TURNO => budget reseta naturalmente (RF-16).
import type { LLMBackend } from "./backend.js";
import { createRlm, type Rlm } from "./llm-query.js";

export interface HostCtxLike {
  modelRegistry?: unknown;
  model?: unknown;
  /** Seam de teste: injeta backend fake sem tocar o host (RNF-14). */
  _inject?: { backend: LLMBackend };
}

export type RlmInstance = Rlm;

export function resolveRlmForTurn(ctx: HostCtxLike | undefined): RlmInstance | null {
  if (process.env.LUAREPL_RLM === "0") return null;
  if (!ctx || !ctx.modelRegistry || !ctx.model) return null;
  const opts = {
    // backend real entra na colagem da tool (createHostRegistryBackend);
    // aqui aceitamos backend resolvido externamente para manter este módulo puro.
    backend: (ctx._inject?.backend ?? null) as never,
    budget: {},
    onEvent: undefined,
  } as Parameters<typeof createRlm>[0];
  return createRlm(opts);
}
