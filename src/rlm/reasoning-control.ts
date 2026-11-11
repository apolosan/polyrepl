// src/rlm/reasoning-control.ts
//
// RF-NARR-AGNOSTIC-01: the reasoning control of a narrative call, in the
// vocabulary of the model's OWN pi-ai API (Adapter).
//
// The host calls `modelRegistry.complete`, which reaches each API's RAW
// `stream()` — every API reads different option names (anthropic-messages:
// thinkingEnabled/effort; google: thinking{}; responses/mistral: reasoningEffort;
// extension providers and bedrock/pi-messages: the simple `reasoning` +
// `thinkingBudgets`). Sending one vocabulary to all of them left every
// non-openai-completions model at its DEFAULT reasoning effort.
//
// The narrative never needs deliberation, so the control asks for the LOWEST
// level the model's `thinkingLevelMap` admits (a `null` entry is a level the
// model cannot run). `kind` tells the ladder whether the off switch can still
// shrink the reasoning:
//   bounded  a positive budget was sent; the off rung can still lower it
//   off      reasoning explicitly disabled
//   floor    the model cannot go lower (lowest admitted level was sent)
//   none     nothing could be sent (non-reasoning or unknown model/API)
// Only `bounded` leaves room for the off switch; for every other kind a
// length cut can only be cured by a larger ceiling (reasoning-reserve.ts).
//
// openai-completions keeps its established contract (RF-NARR-REASON-01): the
// budget is sent only when the model's compat can enforce it.
/**
 * D3: a model can enforce a thinking-token budget only when pi-ai's compat
 * carries one of the two signals — a non-empty `thinkingTokenBudgetField` or
 * `supportsThinkingTokenBudget: true` (openai-completions).
 */
export function modelSupportsThinkingBudget(model: unknown): boolean {
  if (!model || typeof model !== "object") return false;
  const compat = (model as { compat?: unknown }).compat;
  if (!compat || typeof compat !== "object") return false;
  const c = compat as { thinkingTokenBudgetField?: unknown; supportsThinkingTokenBudget?: unknown };
  return (
    (typeof c.thinkingTokenBudgetField === "string" && c.thinkingTokenBudgetField.length > 0) ||
    c.supportsThinkingTokenBudget === true
  );
}

export type ReasoningControlKind = "bounded" | "floor" | "off" | "none";

export interface ReasoningControl {
  kind: ReasoningControlKind;
  options: Record<string, unknown>;
}

interface ModelLike {
  api?: unknown;
  reasoning?: unknown;
  thinkingLevelMap?: Record<string, unknown>;
  compat?: { forceAdaptiveThinking?: unknown };
}

const LEVELS = ["minimal", "low", "medium", "high"] as const;
const SIMPLE_APIS = new Set(["bedrock-converse-stream", "pi-messages"]);
const KNOWN_RAW_APIS = new Set([
  "openai-completions",
  "openai-responses",
  "azure-openai-responses",
  "openai-codex-responses",
  "anthropic-messages",
  "google-generative-ai",
  "google-vertex",
  "mistral-conversations",
]);

/** A level is admitted unless the model's map explicitly marks it `null`. */
function admitted(m: ModelLike, level: string): boolean {
  return m.thinkingLevelMap?.[level] !== null;
}

/** The lowest admitted non-off level (falls back to "minimal"). */
function lowestLevel(m: ModelLike): string {
  return LEVELS.find((l) => admitted(m, l)) ?? "minimal";
}

/** The wire value of a level: the model's mapped string when it has one. */
function wireLevel(m: ModelLike, level: string): string {
  const mapped = m.thinkingLevelMap?.[level];
  return typeof mapped === "string" ? mapped : level;
}

const NONE: ReasoningControl = { kind: "none", options: {} };

export function reasoningControlFor(
  model: unknown,
  req: { noThinking: boolean; budgetTokens?: number },
): ReasoningControl {
  if (!model || typeof model !== "object") return NONE;
  const m = model as ModelLike;
  const api = typeof m.api === "string" ? m.api : "";
  const budget =
    typeof req.budgetTokens === "number" && Number.isFinite(req.budgetTokens) && req.budgetTokens > 0
      ? Math.floor(req.budgetTokens)
      : undefined;

  if (api === "openai-completions") {
    // RF-NARR-REASON-01 / RF-NARR-PROVIDER-02: unchanged — the bound only when
    // enforceable; the off rung omits the level (pi-ai sends the off value).
    if (!req.noThinking && budget !== undefined && modelSupportsThinkingBudget(model)) {
      return { kind: "bounded", options: { reasoningEffort: "minimal", thinkingBudgets: { minimal: budget } } };
    }
    return NONE;
  }
  if (m.reasoning !== true) return NONE;
  const offAdmitted = admitted(m, "off");

  switch (api) {
    case "anthropic-messages": {
      // The API's thinking-budget floor is 1024 tokens, so the narrative's
      // 256-token bound is inexpressible: disable when the model admits it.
      if (offAdmitted) return { kind: "off", options: { thinkingEnabled: false } };
      const level = lowestLevel(m);
      if (m.compat?.forceAdaptiveThinking === true) {
        return { kind: "floor", options: { thinkingEnabled: true, effort: wireLevel(m, level) } };
      }
      return { kind: "floor", options: { thinkingEnabled: true, thinkingBudgetTokens: 1024 } };
    }
    case "google-generative-ai":
    case "google-vertex":
      if (!req.noThinking && budget !== undefined) {
        return { kind: "bounded", options: { thinking: { enabled: true, budgetTokens: budget } } };
      }
      return { kind: "off", options: { thinking: { enabled: false } } };
    case "openai-codex-responses":
      if (req.noThinking) return { kind: "off", options: { reasoningEffort: "none" } };
      return { kind: "bounded", options: { reasoningEffort: wireLevel(m, lowestLevel(m)) } };
    case "openai-responses":
    case "azure-openai-responses":
      // "minimal" is the lowest effort these APIs accept; omitting it would
      // select the model's DEFAULT effort.
      return { kind: "floor", options: { reasoningEffort: wireLevel(m, lowestLevel(m)) } };
    case "mistral-conversations":
      return { kind: "off", options: { reasoningEffort: "none" } };
    default: {
      // Extension providers (their streamSimple receives the options) and the
      // pi-ai APIs that read the simple vocabulary.
      if (!SIMPLE_APIS.has(api) && KNOWN_RAW_APIS.has(api)) return NONE;
      if (req.noThinking && offAdmitted) return { kind: "off", options: {} };
      const level = lowestLevel(m);
      return {
        kind: req.noThinking || budget === undefined ? "floor" : "bounded",
        options: {
          reasoning: level,
          ...(budget !== undefined ? { thinkingBudgets: { [level]: budget } } : {}),
        },
      };
    }
  }
}
