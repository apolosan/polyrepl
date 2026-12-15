/**
 * D3: a model can enforce a thinking-token budget only when pi-ai's compat
 * carries one of the two signals — a non-empty `thinkingTokenBudgetField` or
 * `supportsThinkingTokenBudget: true` (openai-completions).
 */
export declare function modelSupportsThinkingBudget(model: unknown): boolean;
export type ReasoningControlKind = "bounded" | "floor" | "off" | "none";
export interface ReasoningControl {
    kind: ReasoningControlKind;
    options: Record<string, unknown>;
}
export declare function reasoningControlFor(model: unknown, req: {
    noThinking: boolean;
    budgetTokens?: number;
}): ReasoningControl;
