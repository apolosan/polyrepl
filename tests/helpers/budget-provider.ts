// tests/helpers/budget-provider.ts
//
// A provider fake that reproduces the PRODUCTION token accounting.
//
// Every existing narrative fake returns text unconditionally, so the suite can
// never reproduce the defect: reasoning and the answer share the provider
// ceiling (pi-ai, openai-completions.js: "Reasoning and the answer share
// max_tokens here, so an uncapped reasoning phase can consume the whole
// response and leave no answer and no tool call"). This fake implements that
// accounting: it charges the model's reasoning against the ceiling and, when
// the answer no longer fits, returns the production shape of a truncated
// answer — content:null plus a top-level reasoning_content field — which is
// exactly what the real provider returned in the incident
// (.agent/learning/situation.json, 2026-11-10T04:10:49Z).
//
// It is NOT a test file: vitest only collects `tests/**/*.test.ts`.
import { kindOf } from "../unit/narrative-harness.js";

export interface BudgetProviderOptions {
  maxTokens?: number;
  /**
   * pi-ai's ThinkingLevel (RF-NARR-PROVIDER-01). Absent => the provider
   * applies the model's own off level (the reasoning-off escalation).
   */
  reasoningEffort?: string;
  /** pi-ai's per-level thinking budget object. */
  thinkingBudgets?: Record<string, number>;
}

export interface BudgetCall {
  kind: string;
  /** The ceiling the caller asked for (undefined = uncapped). */
  ceiling: number | undefined;
  /** Reasoning tokens charged against the ceiling. */
  thinkingTokens: number;
  /** Tokens left for the answer after the reasoning. */
  answerRoom: number;
  /** True when the answer did not fit — the production failure. */
  truncated: boolean;
  options: BudgetProviderOptions | undefined;
}

export interface BudgetRegistry {
  calls: BudgetCall[];
  complete(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
}

/** Measured reasoning size of the reference model on a narrative prompt. */
export const REASONING_TOKENS = 900;

/** pi-ai DEFAULT_THINKING_BUDGETS (simple-options.ts). */
const DEFAULT_EFFORT_BUDGET: Record<string, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
};

/**
 * The thinking budget the request bounds the reasoning to.
 *
 * RF-NARR-PROVIDER-01: the bound is resolved ONLY from pi-ai's vocabulary —
 * `reasoningEffort` plus the per-level `thinkingBudgets` object. The legacy
 * `thinkingEnabled` / `thinkingBudgetTokens` keys are GONE: no provider reads
 * them, so honouring them here would have modelled a provider that obeys a
 * control the real provider never receives (the "parallel reality" that hid
 * the 2026-11-11 incident).
 *
 * pi-ai: `thinkingBudgetForLevel(level, customBudgets)` = the per-level budget
 * when present, else `DEFAULT_THINKING_BUDGETS[level]`; no level requested
 * means the model reasons OFF.
 */
export function thinkingBudgetOf(options: BudgetProviderOptions | undefined): number | undefined {
  if (!options) return undefined;
  if (options.reasoningEffort === undefined) return 0;
  const perLevel = options.thinkingBudgets?.[options.reasoningEffort];
  if (typeof perLevel === "number") return perLevel;
  return DEFAULT_EFFORT_BUDGET[options.reasoningEffort] ?? 0;
}

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function promptOf(context: unknown): string {
  const messages = (context as { messages?: Array<{ content?: unknown }> })?.messages;
  const last = messages?.[messages.length - 1];
  return typeof last?.content === "string" ? last.content : "";
}

/**
 * Build the fake registry. `replies` maps a phase kind ("specific", "merge",
 * "reflection", "situation") to the text the model would answer.
 */
export interface BudgetRegistryOptions {
  /**
   * Model a provider that IGNORES the thinking budget: every call is truncated
   * inside the reasoning phase unless the request disables the reasoning
   * outright (thinkingEnabled === false) — the RF-NARR-BUDGET-05 escalation case.
   */
  truncateAll?: boolean;
  /**
   * RF-NARR-PROVIDER-01: model the MEASURED provider of the 2026-11-11
   * incident — the reasoning consumes the whole ceiling whatever the request
   * asks for (observed: reasoningTokens 1535 of maxTokens 1536, stopReason
   * "length"). The request's reasoning control is IGNORED.
   */
  ignoresThinkingBudget?: boolean;
}

export function makeBudgetRegistry(
  replies: Record<string, string>,
  registryOptions?: BudgetRegistryOptions,
): BudgetRegistry {
  const calls: BudgetCall[] = [];
  return {
    calls,
    async complete(_model: unknown, context: unknown, options?: unknown) {
      const opts = options as BudgetProviderOptions | undefined;
      const kind = kindOf(promptOf(context));
      // A kind with no canned reply still answers: an EMPTY body would make the
      // backend throw EmptyResponseError and mask the budget behaviour under test.
      const reply = replies[kind] ?? "acknowledged";
      const neededAnswer = approxTokens(reply);
      const bound = thinkingBudgetOf(opts);
      const ceiling = typeof opts?.maxTokens === "number" ? opts.maxTokens : Number.POSITIVE_INFINITY;
      const thinkingTokens = registryOptions?.ignoresThinkingBudget
        ? // The reasoning eats the whole ceiling (the measured behaviour).
          Number.isFinite(ceiling) ? ceiling : REASONING_TOKENS
        : bound === undefined
          ? REASONING_TOKENS
          : Math.min(bound, REASONING_TOKENS);
      const answerRoom = ceiling - thinkingTokens;
      const truncated = registryOptions?.truncateAll
        ? thinkingTokens > 0
        : answerRoom < neededAnswer;
      calls.push({
        kind,
        ceiling: opts?.maxTokens,
        thinkingTokens,
        answerRoom,
        truncated,
        options: opts,
      });
      const usage = {
        input: 10,
        output: thinkingTokens + (truncated ? 0 : neededAnswer),
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 10 + thinkingTokens,
      };
      if (truncated) {
        // The production shape: no text content, the reasoning on the envelope.
        return {
          role: "assistant",
          content: null,
          reasoning_content:
            "We need answer in Portuguese BR plain prose only, <=2000 chars, " +
            "describe the current turn exactly as the [CONTEXT] section describes the action.",
          stopReason: "length",
          usage,
        };
      }
      return {
        role: "assistant",
        content: [{ type: "text", text: reply }],
        stopReason: "stop",
        usage,
      };
    },
  };
}

/** A minimal model object for the host-registry backend. */
export function fakeModel(): never {
  // RF-NARR-REASON-01: boundable compat so a budget sent through
  // createHostRegistryBackend stays on the wire in contract tests.
  return {
    id: "test-model",
    provider: "test",
    api: "openai-completions",
    compat: { supportsThinkingTokenBudget: true },
  } as never;
}
