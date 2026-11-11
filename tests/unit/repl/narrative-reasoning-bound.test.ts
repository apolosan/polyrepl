// tests/unit/repl/narrative-reasoning-bound.test.ts
//
// RF-NARR-REASON-01: reasoning options are sent ONLY when the resolved model's
// compat can enforce the thinking-token budget. The configured model
// opencode-go/glm-5.3-flash has neither thinkingTokenBudgetField nor
// supportsThinkingTokenBudget — the 256-token budget was DROPPED SILENTLY and
// unbounded reasoning ate the whole ceiling (journal: reasoningTokens 985/1535).
import { describe, expect, it } from "vitest";
import { buildProviderOptions, createHostRegistryBackend, modelSupportsThinkingBudget } from "../../../src/rlm/backend.js";
import { fakeModel, makeBudgetRegistry } from "../../helpers/budget-provider.js";

function modelWithCompat(compat: Record<string, unknown> | undefined) {
  const base = fakeModel() as Record<string, unknown>;
  return { ...base, compat };
}

const UNBOUNDABLE = modelWithCompat(undefined);
const BOUNDABLE = modelWithCompat({ supportsThinkingTokenBudget: true });
const BOUNDABLE_FIELD = modelWithCompat({ thinkingTokenBudgetField: "reasoning_tokens" });

describe("RF-NARR-REASON-01: the thinking budget is only sent when it can be enforced", () => {
  it("modelSupportsThinkingBudget reads the two compat signals pi-ai uses", () => {
    expect(modelSupportsThinkingBudget(UNBOUNDABLE)).toBe(false);
    expect(modelSupportsThinkingBudget(BOUNDABLE)).toBe(true);
    expect(modelSupportsThinkingBudget(BOUNDABLE_FIELD)).toBe(true);
    expect(modelSupportsThinkingBudget(undefined)).toBe(false);
    expect(modelSupportsThinkingBudget({})).toBe(false);
  });

  it("an unboundable model gets NO reasoning options on the wire (the prose survives)", () => {
    const opts = buildProviderOptions(undefined, undefined, undefined, 10_000, 1536, 256, false);
    expect(opts).toBeDefined();
    expect(opts!.reasoningEffort).toBeUndefined();
    expect(opts!.thinkingBudgets).toBeUndefined();
    expect(opts!.maxTokens).toBe(1536);
  });

  it("a boundable model KEEPS the reasoning budget (reasoningEffort minimal + thinkingBudgets)", () => {
    for (const model of [BOUNDABLE, BOUNDABLE_FIELD]) {
      const registry = makeBudgetRegistry({});
      const backend = createHostRegistryBackend(registry as never, model as never);
      void backend.complete("p", { maxTokens: 1536, thinkingBudgetTokens: 256 }).catch(() => undefined);
      const sent = registry.calls[0]?.options as Record<string, unknown> | undefined;
      expect(sent?.reasoningEffort).toBe("minimal");
      expect((sent?.thinkingBudgets as Record<string, number> | undefined)?.minimal).toBe(256);
    }
  });

  it("the host backend strips the budget for an unboundable model (end to end)", () => {
    const registry = makeBudgetRegistry({});
    const backend = createHostRegistryBackend(registry as never, UNBOUNDABLE as never);
    void backend.complete("p", { maxTokens: 1536, thinkingBudgetTokens: 256 }).catch(() => undefined);
    const sent = registry.calls[0]?.options as Record<string, unknown> | undefined;
    expect(sent?.reasoningEffort).toBeUndefined();
    expect(sent?.thinkingBudgets).toBeUndefined();
  });
});
