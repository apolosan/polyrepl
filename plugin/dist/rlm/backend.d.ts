import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { type ReasoningControlKind } from "./reasoning-control.js";
export { modelSupportsThinkingBudget } from "./reasoning-control.js";
/** Structural subset of the ModelRegistry used by the backend (eases test fakes). */
export interface HostRegistryLike {
    complete(model: Model<string>, context: Context, options?: unknown): Promise<AssistantMessage>;
}
/**
 * RF-NARR-ACCT-01: the provider's OWN token accounting for one call.
 * Reported, never estimated: the 2026-11-10 incident could only be diagnosed
 * from estimates because the real numbers were invisible.
 */
export interface ProviderCallUsage {
    inputTokens?: number;
    outputTokens?: number;
    /** The reasoning subset of the output, when the provider reports it. */
    reasoningTokens?: number;
    totalTokens?: number;
}
/**
 * RF-NARR-ACCT-01: the provider request options that were ACTUALLY SENT.
 * The summary is a SAFE SUBSET: the abort signal, the provider headers and
 * the session id are never journalled.
 */
export interface ProviderRequestSummary {
    maxTokens?: number;
    timeoutMs?: number;
    /** pi-ai's ThinkingLevel (RF-NARR-PROVIDER-03). */
    reasoningEffort?: string;
    /** pi-ai's per-level thinking budget object (RF-NARR-PROVIDER-03). */
    thinkingBudgets?: Record<string, number>;
    /** RF-NARR-AGNOSTIC-01: anthropic adaptive effort / simple-vocabulary level actually sent. */
    effort?: string;
    reasoning?: string;
    /** RF-NARR-AGNOSTIC-01: what the reasoning control could do (bounded|floor|off|none). */
    reasoningControl?: ReasoningControlKind;
    /** RF-NARR-AGNOSTIC-05: the learned reasoning reserve added to the ceiling. */
    reservedTokens?: number;
}
/** RF-NARR-ACCT-01: what the provider said about one call. */
export interface ProviderCallMeta {
    stopReason?: string;
    usage?: ProviderCallUsage;
    provider?: string;
    model?: string;
    /** The options actually sent (safe subset). */
    options?: ProviderRequestSummary;
}
/**
 * RF-NARR-ACCT-01: the journal-safe projection of the provider options.
 * A signal, a header map and a session id are dropped on purpose: the journal
 * is an append-only file that outlives the turn.
 */
export declare function summarizeProviderOptions(sent: Record<string, unknown> | undefined): ProviderRequestSummary | undefined;
/**
 * RF-NARR-ACCT-01: project the provider's answer envelope onto the journal
 * fields. A provider that reports nothing yields an empty projection (never
 * a fabricated zero).
 */
export declare function providerCallMeta(message: unknown, sent: Record<string, unknown> | undefined, narrative?: {
    control: ReasoningControlKind;
    reservedTokens: number;
}): ProviderCallMeta;
export interface CompleteOptions {
    /** System prompt opcional da sub-chamada. */
    system?: string;
    /**
     * RF-NARR-LADDER-06: the HOST-enforced rung deadline. The backend joins it to
     * `signal` for the provider request, so a timed-out rung is cut (no ghost
     * request) while `signal` keeps the caller's own signal by identity.
     */
    rungSignal?: AbortSignal;
    /**
     * RF-NARR-ACCT-01: observes the provider's own accounting of this call.
     * The observer is called once per provider round with the stopReason, the
     * reported usage and the options actually sent.
     */
    onResponse?: (meta: ProviderCallMeta) => void;
    /**
     * RF-NARR-ACCT-01: the ladder rung of this attempt. Journal metadata only —
     * it is NEVER forwarded to the provider.
     */
    rung?: number;
    /**
     * RF-NARR-ACCT-01: the narrative phase this attempt belongs to
     * ("context.query", "situation.query", "reflection.query"). Journal
     * metadata only — it is NEVER forwarded to the provider.
     */
    phase?: string;
    /**
     * M1/M3/M4: journal-only attribution of the call — never forwarded to the
     * provider (buildProviderOptions only reads the provider keys).
     */
    model?: string;
    sessionId?: string;
    turnId?: string;
    gateWaitMs?: number;
    /** Cancelamento cooperativo propagado ao host. */
    signal?: AbortSignal;
    /**
     * RF-IO-09: optional UI locale override for this call. When set, the RLM
     * choke-point prepends the locale directive (in this locale) to the prompt
     * sent to the backend AND drives the locale-mismatch check on the response.
     * When unset, the RLM falls back to recallLocale() (one-time per-process
     * cache lookup; subsequent calls are zero-I/O).
     */
    locale?: "en-us" | "pt-br";
    /**
     * RF-NMCP-024: when false, the MCP tool surface is NOT declared for this
     * call (`context.tools` stays undefined — legacy no-tools call shape),
     * `toolLoop.tools()` is never invoked (no declaredTools() I/O) and no tool
     * round is executed — even when a toolLoop is attached to the backend.
     * The three narrative generators ([CONTEXT], [SITUATION],
     * [REFLECTION]) pass false; the REPL host-call path omits the flag and keeps
     * the tool-enabled default (RF-NMCP-008). Default: true (flag absent).
     */
    useTools?: boolean;
    /**
     * RF-NMCP-025: per-call provider deadline (Deadline pattern), forwarded as
     * `timeoutMs` in the provider request options. A provider timeout REJECTS
     * the call, so the caller's graceful degradation (notice-only section) owns
     * the failure — the turn never breaks. Unset = provider/host default (the
     * host-call path is intentionally unbounded by this knob).
     */
    timeoutMs?: number;
    /**
     * RF-NARR-LAT (2026-11-08): explicit OUTPUT-token budget for this call,
     * forwarded as maxTokens in the provider request options. The narrative
     * phases generate short bodies; without a cap the provider answers with
     * 2500-3600 tokens (~20 s at the measured ~180 tok/s), which exhausts the
     * shared narrative pool and starves the next phase. Unset = provider default
     * (the REPL host-call path stays unbounded by this knob).
     */
    maxTokens?: number;
    /**
     * RF-NARR-BUDGET-02: the bounded reasoning budget (tokens) for this call.
     * Reasoning and the answer share the provider ceiling, so an unbounded
     * reasoning phase can consume the whole response. The provider maps this to
     * its own knob (Anthropic thinking.budget_tokens; OpenAI reasoning_effort
     * plus per-level thinking budgets). Unset = the provider default.
     */
    thinkingBudgetTokens?: number;
    /**
     * RF-NARR-BUDGET-05: ask the provider for NO reasoning at all. Used by the
     * narrative escalation, which retries once with the reasoning disabled when
     * the answer was truncated inside the reasoning phase.
     */
    noThinking?: boolean;
    /**
     * RF-3122: the largest ceiling (maxTokens + reasoning reserve) this call may carry — what its
     * remaining lease can pay. The reserve is clipped to it, never the phase's own answer room.
     */
    maxCeilingTokens?: number;
    /**
     * RF-220: when true (default), extractAssistantText falls back to
     * ThinkingContent blocks when TextContent is absent. When false, the
     * strict pre-RF-220 behavior is preserved (throw EmptyResponseError on
     * no text).
     */
    fallbackToThinking?: boolean;
    /**
     * RF-220 v2: when true (default), extractAssistantText ALSO falls back to
     * ToolCall blocks AND any other non-text content (via JSON serialization
     * of any available string fields) when neither text nor thinking exists.
     * This covers models that return ONLY ToolCall blocks (model wanted to
     * call a tool but RLM has no tool router) or unknown block types.
     * When false, only ThinkingContent is the fallback (RF-220 v1 behavior).
     */
    fallbackToAnyContent?: boolean;
}
/** The single injectable LLM-backend interface (FakeBackend in tests, RNF-14). */
export interface LLMBackend {
    complete(prompt: string, opts?: CompleteOptions): Promise<string>;
}
export interface SubLlmToolSpec {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
}
export interface ToolLoopHooks {
    /** Tools declared to the model for this call (empty = no tool support). */
    tools(): Promise<SubLlmToolSpec[]>;
    /** Execute one tool call; the returned text becomes the tool result. */
    execute(name: string, args: Record<string, unknown>): Promise<string>;
    /** Hard cap of tool rounds per sub-LLM call (default 3). */
    maxRounds?: number;
    /** Observability hook (journal / tests). */
    onRound?: (info: {
        round: number;
        tool: string;
        ok: boolean;
    }) => void;
}
export interface SubLlmToolCall {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
}
/**
 * RF-220: marker prepended to text extracted from non-text content
 * (ThinkingContent, ToolCall, unknown blocks). Lets downstream parsers
 * detect when the model did not produce clean text content.
 */
export declare const THINKING_ONLY_MARKER = "[non-text-fallback]";
/**
 * Typed error: the response carried no useful block — text, thinking, tool call
 * or any other extractable content (RF-13/S0 + RF-220).
 * Thrown only when EVERY block was skipped and the string serialization
 * produced no usable content.
 */
/**
 * RF-222: typed error for a provider-side failure.
 *
 * pi-ai RESOLVES (it does not throw) when the upstream request fails: it returns
 * an AssistantMessage with `stopReason: "error"`, a populated `errorMessage` and
 * `content: []`. Feeding that message straight into content extraction turned
 * every upstream failure (400/401/429/network) into a generic "no extractable
 * text" report, which made the real cause invisible. This error carries the
 * upstream diagnostic instead.
 */
export declare class ProviderResponseError extends Error {
    readonly code = "PROVIDER_ERROR";
    readonly stopReason: string;
    /** Redacted upstream detail (RNF-12) — safe to log and to show the model. */
    readonly errorMessage: string;
    constructor(stopReason: string, errorMessage: string);
}
/** RF-222: the sub-LLM call was cancelled upstream (user abort), not empty. */
export declare class ProviderAbortedError extends Error {
    readonly code = "PROVIDER_ABORTED";
    constructor(detail?: string);
}
/**
 * RF-221: per-provider session-affinity header policy (Strategy + Null Object).
 *
 * pi-coding-agent attaches these headers only on the main-agent path
 * (core/sdk.js -> mergeProviderAttributionHeaders). An extension calling
 * modelRegistry.complete() directly must attach them itself, otherwise
 * opencode-go rejects the call with 400 MissingSessionID. Providers outside the
 * opencode family must NOT receive them, so identity never leaks sideways.
 *
 * @returns a fresh header map, or undefined when the call needs none.
 */
export declare function resolveProviderSessionHeaders(model: Model<string> | undefined | null, sessionId: string | undefined | null): Record<string, string> | undefined;
export declare class EmptyResponseError extends Error {
    readonly code = "EMPTY_RESPONSE";
    constructor(detail?: string);
}
/**
 * RF-220 + Fallback Pattern + Chain of Responsibility: extract usable
 * text from an AssistantMessage with progressively broader fallbacks.
 *
 * Priority order (Chain of Responsibility):
 *   1. TextContent blocks — concatenated in order. Most models return these.
 *   2. ThinkingContent blocks — concatenated in order, prefixed with
 *      THINKING_ONLY_MARKER (only when fallbackToThinking !== false).
 *   3. ToolCall and other non-text blocks — for each remaining block,
 *      extract any available string fields (ToolCall name/id/arguments
 *      JSON-serialized, etc.), joined with newlines, prefixed with the
 *      marker (only when fallbackToAnyContent !== false).
 *   4. EmptyResponseError — thrown when content is empty or every block
 *      is malformed AND no string could be extracted at any priority.
 *
 * The marker prefix is mandatory because non-text content and text content
 * use different conventions: downstream parsers (reflection axis-marker
 * normalizer, context merge) may treat them
 * differently — the marker lets them opt-out via pattern matching.
 */
export declare function extractAssistantText(msg: unknown, opts?: {
    fallbackToThinking?: boolean;
    fallbackToAnyContent?: boolean;
}): string;
/** RF-3118 (tests): forget every remembered reasoning-mandatory model. */
export declare function resetReasoningMandatoryForTests(): void;
export declare function createHostRegistryBackend(registry: HostRegistryLike, model: Model<string>, sessionId?: string, toolLoop?: ToolLoopHooks): LLMBackend;
/**
 * RF-221: assembles the provider call options, omitting the whole object when no
 * option applies so the legacy no-options call shape is preserved verbatim.
 *
 * RF-NARR-PROBE-01: EXPORTED so the probe sends EXACTLY the shape the
 * narrative sends — a probe that builds its own request would measure a
 * different thing than the production path.
 */
export declare function buildProviderOptions(signal: AbortSignal | undefined, sessionId: string | undefined, headers: Record<string, string> | undefined, timeoutMs?: number, maxTokens?: number, thinkingBudgetTokens?: number, noThinking?: boolean, 
/** RF-NARR-REASON-01: the resolved model — its compat gates the reasoning options. */
model?: unknown): Record<string, unknown> | undefined;
/**
 * Fake backend for tests (RNF-14: zero network in the suite). Scripted replies:
 * a function or a list consumed in order (the last one repeats).
 */
export declare function createFakeBackend(script: string[] | ((prompt: string, call: number) => string)): LLMBackend & {
    calls: Array<{
        prompt: string;
    }>;
};
