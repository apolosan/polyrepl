// S0/M1 — Gateway/Facade over ctx.modelRegistry ("Route R", the host's public facade).
// ZERO @earendil-works/pi-ai imports OUTSIDE this module (plan §4).
// Types-only import (disappears into the build); the project's single pi-ai touch point (plan §4).
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { redact } from "./redact.js";
import { reasoningControlFor, type ReasoningControlKind } from "./reasoning-control.js";
import {
  hasReasoningReserve,
  REASONING_RESERVE_SEED_TOKENS,
  reasoningReserveFor,
  recordReasoningObservation,
} from "./reasoning-reserve.js";
export { modelSupportsThinkingBudget } from "./reasoning-control.js";

/** Structural subset of the ModelRegistry used by the backend (eases test fakes). */
export interface HostRegistryLike {
  complete(
    model: Model<string>,
    context: Context,
    options?: unknown,
  ): Promise<AssistantMessage>;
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
export function summarizeProviderOptions(
  sent: Record<string, unknown> | undefined,
): ProviderRequestSummary | undefined {
  if (!sent) return undefined;
  const summary: ProviderRequestSummary = {};
  if (typeof sent.maxTokens === "number") summary.maxTokens = sent.maxTokens;
  if (typeof sent.timeoutMs === "number") summary.timeoutMs = sent.timeoutMs;
  if (typeof sent.reasoningEffort === "string") summary.reasoningEffort = sent.reasoningEffort;
  if (typeof sent.effort === "string") summary.effort = sent.effort;
  if (typeof sent.reasoning === "string") summary.reasoning = sent.reasoning;
  // RF-NARR-PROVIDER-03: the journal records the keys pi-ai actually reads, so
  // the recorded options ARE the options the provider received. The legacy
  // `thinkingEnabled` / `thinkingBudgetTokens` keys are gone (no provider reads
  // them) and must never reach the journal.
  if (typeof sent.thinkingBudgets === "object" && sent.thinkingBudgets !== null) {
    const projected: Record<string, number> = {};
    for (const [level, value] of Object.entries(sent.thinkingBudgets as Record<string, unknown>)) {
      if (typeof value === "number") projected[level] = value;
    }
    if (Object.keys(projected).length > 0) summary.thinkingBudgets = projected;
  }
  return Object.keys(summary).length > 0 ? summary : undefined;
}

/**
 * RF-NARR-ACCT-01: project the provider's answer envelope onto the journal
 * fields. A provider that reports nothing yields an empty projection (never
 * a fabricated zero).
 */
export function providerCallMeta(
  message: unknown,
  sent: Record<string, unknown> | undefined,
  narrative?: { control: ReasoningControlKind; reservedTokens: number },
): ProviderCallMeta {
  const m = (message ?? {}) as Record<string, unknown>;
  const meta: ProviderCallMeta = {};
  if (typeof m.stopReason === "string") meta.stopReason = m.stopReason;
  const raw = m.usage as
    | { input?: number; output?: number; reasoning?: number; totalTokens?: number }
    | undefined;
  if (raw && typeof raw === "object") {
    const usage: ProviderCallUsage = {};
    if (typeof raw.input === "number") usage.inputTokens = raw.input;
    if (typeof raw.output === "number") usage.outputTokens = raw.output;
    if (typeof raw.reasoning === "number") usage.reasoningTokens = raw.reasoning;
    if (typeof raw.totalTokens === "number") usage.totalTokens = raw.totalTokens;
    if (Object.keys(usage).length > 0) meta.usage = usage;
  }
  if (typeof m.provider === "string") meta.provider = m.provider;
  if (typeof m.model === "string") meta.model = m.model;
  const options = summarizeProviderOptions(sent);
  if (options) meta.options = options;
  if (narrative !== undefined) {
    meta.options = {
      ...(meta.options ?? {}),
      reasoningControl: narrative.control,
      ...(narrative.reservedTokens > 0 ? { reservedTokens: narrative.reservedTokens } : {}),
    };
  }
  return meta;
}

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

// ---------------------------------------------------------------------------
// RF-NMCP-008 / RNF-NMCP-006: bounded tool loop for EVERY sub-LLM call.
//
// The MCP layer injects hooks here (the single choke point through which all
// generators run: reflection, context, situation, learner, RLM
// workers, compaction). When `tools()` returns an empty list the legacy
// no-tools call shape is preserved byte-for-byte (audit P-09 spirit).
// ---------------------------------------------------------------------------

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
  onRound?: (info: { round: number; tool: string; ok: boolean }) => void;
}

const DEFAULT_MAX_TOOL_ROUNDS = 3;

export interface SubLlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** Extract ToolCall blocks from an AssistantMessage (RF-220-aware). */
function extractToolCalls(message: AssistantMessage): SubLlmToolCall[] {
  const out: SubLlmToolCall[] = [];
  const content = Array.isArray(message?.content) ? message.content : [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const candidate = block as { type?: unknown; id?: unknown; name?: unknown; arguments?: unknown };
    if (candidate.type !== "toolCall") continue;
    if (typeof candidate.id !== "string" || typeof candidate.name !== "string") continue;
    const args = candidate.arguments;
    out.push({
      id: candidate.id,
      name: candidate.name,
      arguments: args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {},
    });
  }
  return out;
}

/**
 * RF-220: marker prepended to text extracted from non-text content
 * (ThinkingContent, ToolCall, unknown blocks). Lets downstream parsers
 * detect when the model did not produce clean text content.
 */
export const THINKING_ONLY_MARKER = "[non-text-fallback]";

/**
 * RF-220 v4: Reasoning-content top-level fields.
 *
 * pi-ai/openai-completions.js produces AssistantMessage with content:null
 * + top-level reasoning_content/reasoning/reasoning_text for opencode-go/deepseek-v4-*
 * and kimi-k2.6 in reasoning-only mode. v1/v2/v3 missed these fields.
 *
 * Mirror of OPENAI_COMPLETIONS_REASONING_FIELDS in pi-ai/openai-completions.js:135.
 */
const REASONING_TOP_LEVEL_FIELDS = ["reasoning_content", "reasoning", "reasoning_text"] as const;

/** RF-220 v4: cap to prevent envelope saturation (DEFAULT_MAX_BYTES = 50 KB). */
const REASONING_DETAILS_MAX_BYTES = 50_000;

/**
 * RF-220 v4: sanitize reasoning_details before exposing as text.
 *
 * Provider reasoning_details may include cryptographic IDs, encrypted blobs,
 * or provider signatures (e.g. OpenRouter reasoning.signature, reasoning.encrypted).
 * Naively JSON.stringify-ing the whole object would leak those into the agent
 * envelope and from there into the model context window.
 *
 * Whitelist strategy: allow only object/array payloads whose keys do NOT
 * match sensitive patterns (signature, encrypted, summary, key, secret, token).
 * Returns the JSON string when safe; null otherwise (caller falls through to
 * EmptyResponseError, preserving fail-safe semantics).
 *
 * Size cap: payloads > 50KB are rejected to prevent envelope saturation.
 */
function extractFromReasoningSignature(msg: unknown): string | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  const content = m.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    // pi-ai 0.85.1 places the JSON-stringified reasoning_details in the
    // thinkingSignature field of thinking blocks. Read it and feed through
    // the existing sanitizer (which understands the v0.84.3 top-level shape).
    const sig = b.thinkingSignature;
    if (typeof sig !== "string" || sig.length === 0) continue;
    // Try to parse it as JSON and pass through the existing sanitizer.
    // If it fails to parse, fall back to including the raw string (which the
    // outer envelope can show as fallback reasoning content).
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(sig);
    } catch {
      // Not valid JSON. Return the raw string with marker so callers can still
      // surface the reasoning text rather than drop it on the floor.
      if (sig.trim().length > 0) {
        return `${THINKING_ONLY_MARKER}\n${sig}`;
      }
      continue;
    }
    // Valid JSON. Reuse the sanitizer (treat as if it were a top-level
    // reasoning_details field) so signature blocks in v0.85.1 get the same
    // security treatment (reasoning.encrypted, etc.) as v0.84.3.
    if (Array.isArray(parsed)) {
      const sanitized = sanitizeReasoningDetails(parsed);
      if (sanitized !== null) return `${THINKING_ONLY_MARKER}\n${sanitized}`;
    } else if (parsed && typeof parsed === "object") {
      // Object form (single detail) — wrap in array so the sanitizer accepts.
      const wrapped = sanitizeReasoningDetails([parsed]);
      if (wrapped !== null) return `${THINKING_ONLY_MARKER}\n${wrapped}`;
    }
  }
  return null;
}

function sanitizeReasoningDetails(details: unknown): string | null {
  if (details === null || details === undefined) return null;
  // Hard-blocked keys: tokens, raw secrets. Never allowed.
  const HARD_BLOCKED_KEYS = /(^key$|^secret$|^token$)/i;
  // SOFT-BLOCKED keys: blocked UNLESS the object has a "type" discriminator
  // identifying a safe reasoning variant (reasoning.text, reasoning, reasoning.delta).
  const SOFT_BLOCKED_KEYS = /^(signature|encrypted|summary)$/i;
  // Type values that are ALWAYS blocked (opaque blobs from provider).
  const BLOCKED_TYPES = new Set(["reasoning.encrypted", "reasoning.summary"]);
  // Type values that are SAFE (text-like reasoning variants).
  const SAFE_TYPES = new Set(["reasoning.text", "reasoning", "reasoning.delta"]);

  // Helper: returns true if obj (or any descendant array item) carries a SAFE type discriminator.
  const hasSafeType = (obj: unknown): boolean => {
    if (!obj || typeof obj !== "object") return false;
    if (Array.isArray(obj)) return obj.some((it) => hasSafeType(it));
    const t = (obj as Record<string, unknown>).type;
    if (typeof t === "string" && SAFE_TYPES.has(t)) return true;
    // Recurse into values.
    return Object.values(obj as Record<string, unknown>).some((v) => hasSafeType(v));
  };



  const scan = (obj: unknown): boolean => {
    if (!obj || typeof obj !== "object") return true;
    // Empty containers are not useful — reject.
    if (Array.isArray(obj) && obj.length === 0) return false;
    if (!Array.isArray(obj) && Object.keys(obj as object).length === 0) return false;

    // Determine whether this object/array has a SAFE type discriminator (rooted anywhere).
    // If yes, soft-blocked keys (signature/encrypted/summary) are allowed.
    const safeContext = hasSafeType(obj);

    const entries = Array.isArray(obj)
      ? obj.map((item) => [item, item] as [unknown, unknown])
      : Object.entries(obj as object);
    for (const [k, v] of entries) {
      if (typeof k === "string") {
        // Hard-blocked keys always block.
        if (HARD_BLOCKED_KEYS.test(k)) return false;
        // `type` field set to blocked opaque type → block.
        if (k === "type" && typeof v === "string" && BLOCKED_TYPES.has(v)) return false;
        // SOFT-BLOCKED key: only allowed when this object's tree has a SAFE type.
        if (!safeContext && SOFT_BLOCKED_KEYS.test(k)) return false;
        // Defense in depth: string values shorter than 100 chars with sensitive substrings are blocked.
        if (typeof v === "string" && (HARD_BLOCKED_KEYS.test(v) || SOFT_BLOCKED_KEYS.test(v)) && v.length < 100) return false;
      }
      // Recurse into nested objects/arrays.
      if (v && typeof v === "object" && !scan(v)) return false;
    }
    return true;
  };
  if (!scan(details)) return null;
  try {
    const json = JSON.stringify(details);
    if (!json || json === "{}" || json === "[]") return null;
    if (json.length > REASONING_DETAILS_MAX_BYTES) return null;
    return json;
  } catch {
    return null;
  }
}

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
export class ProviderResponseError extends Error {
  readonly code = "PROVIDER_ERROR";
  readonly stopReason: string;
  /** Redacted upstream detail (RNF-12) — safe to log and to show the model. */
  readonly errorMessage: string;
  constructor(stopReason: string, errorMessage: string) {
    super(`PROVIDER_ERROR: sub-LLM provider request failed (stopReason=${stopReason}): ${errorMessage}`);
    this.name = "ProviderResponseError";
    this.stopReason = stopReason;
    this.errorMessage = errorMessage;
  }
}

/** RF-222: the sub-LLM call was cancelled upstream (user abort), not empty. */
export class ProviderAbortedError extends Error {
  readonly code = "PROVIDER_ABORTED";
  constructor(detail?: string) {
    super(
      detail !== undefined && detail.length > 0
        ? `PROVIDER_ABORTED: sub-LLM request aborted (${detail})`
        : "PROVIDER_ABORTED: sub-LLM request aborted",
    );
    this.name = "ProviderAbortedError";
  }
}

/**
 * RF-222: maps a provider-failed AssistantMessage to a typed error, or null when
 * the stop reason carries no failure. Kept pure so it is exhaustively testable.
 */
function providerErrorFrom(msg: unknown): Error | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  const stopReason = typeof m.stopReason === "string" ? m.stopReason : undefined;
  if (stopReason !== "error" && stopReason !== "aborted") return null;
  const detail = typeof m.errorMessage === "string" ? redact(m.errorMessage.trim()) : "";
  if (stopReason === "aborted") return new ProviderAbortedError(detail.length > 0 ? detail : undefined);
  return new ProviderResponseError(stopReason, detail.length > 0 ? detail : "provider returned no error detail");
}

/** RF-221: opencode-family providers route requests by host. */
const OPENCODE_HOST = "opencode.ai";

/** Exact-host match; malformed or absent URLs fail closed (no header, no throw). */
function matchesHost(baseUrl: unknown, expectedHost: string): boolean {
  if (typeof baseUrl !== "string" || baseUrl.length === 0) return false;
  try {
    return new URL(baseUrl).hostname === expectedHost;
  } catch {
    return false;
  }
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
export function resolveProviderSessionHeaders(
  model: Model<string> | undefined | null,
  sessionId: string | undefined | null,
): Record<string, string> | undefined {
  if (typeof sessionId !== "string" || sessionId.trim().length === 0) return undefined;
  if (!model || typeof model !== "object") return undefined;
  const m = model as { provider?: unknown; baseUrl?: unknown };
  const isOpencodeFamily =
    m.provider === "opencode" || m.provider === "opencode-go" || matchesHost(m.baseUrl, OPENCODE_HOST);
  if (!isOpencodeFamily) return undefined;
  return { "x-opencode-session": sessionId, "x-opencode-client": "pi" };
}

export class EmptyResponseError extends Error {
  readonly code = "EMPTY_RESPONSE";
  constructor(detail?: string) {
    super(
      detail !== undefined
        ? `EMPTY_RESPONSE: assistant message sem blocos de texto (${detail})`
        : "EMPTY_RESPONSE: assistant message sem blocos de texto",
    );
    this.name = "EmptyResponseError";
  }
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
export function extractAssistantText(
  msg: unknown,
  opts: { fallbackToThinking?: boolean; fallbackToAnyContent?: boolean } = {},
): string {
  const fallbackToThinking = opts.fallbackToThinking !== false;
  const fallbackToAnyContent = opts.fallbackToAnyContent !== false;
  // Phase 1: extract from msg.content (string, object, or array of blocks).
  const fromContent = extractFromContent(msg, fallbackToThinking, fallbackToAnyContent);
  if (fromContent !== null) return fromContent;
  // Phase 2 (RF-220 v3): top-level message-field fallback when content is
  // absent/empty/malformed but the response carries the answer elsewhere.
  const fromTopLevel = extractFromTopLevelFields(msg);
  if (fromTopLevel !== null) return fromTopLevel;
  // RF-220 v6 Phase 3: extract reasoning_details from block.thinkingSignature
  // (the runtime shape produced by pi-ai@0.85.1, where reasoning_details
  // moved from AssistantMessage.reasoning_details into the thinking block's
  // JSON-stringified thinkingSignature field).
  const fromThinkingSig = extractFromReasoningSignature(msg);
  if (fromThinkingSig !== null) return fromThinkingSig;

  // Safety net: nothing usable extracted at any priority. A provider failure is
  // reported as itself (RF-222) rather than as a misleading empty response.
  throw (
    providerErrorFrom(msg) ??
    new EmptyResponseError(
    fallbackToAnyContent
      ? "no extractable text, thinking, or other content blocks"
      : fallbackToThinking
        ? "no text or thinking blocks"
        : "fallbackToThinking disabled and no text blocks",
    )
  );
}

/**
 * RF-220 v3: extracts text from msg.content in any of its real-world shapes.
 *
 * Priority order:
 *   0  — content is a non-empty string (return trimmed)
 *   0.5 — content is a non-array object with text-like fields
 *         ({text,message,output,response}; first non-empty wins)
 *   1  — content array: text blocks (concatenated)
 *   2  — content array: thinking blocks (gated by fallbackToThinking)
 *   3  — content array: toolCall / unknown blocks (gated by fallbackToAnyContent)
 *
 * Returns null when nothing usable is found; caller decides next tier or throw.
 */
function extractFromContent(
  msg: unknown,
  fallbackToThinking: boolean,
  fallbackToAnyContent: boolean,
): string | null {
  if (!msg) return null;
  const content = (msg as { content?: unknown }).content;

  // Priority 0: content as plain string (e.g. reasoning-only responses or
  // non-conformant adapters that bypass content-block normalization).
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  // Priority 0.5: content as non-array object with text-like fields.
  if (
    content !== null &&
    content !== undefined &&
    typeof content === "object" &&
    !Array.isArray(content)
  ) {
    const fromObject = extractTextLikeFromObject(content as Record<string, unknown>);
    if (fromObject !== null) return fromObject;
    return null;
  }

  // Priorities 1-3: content array (existing v1/v2 logic preserved verbatim).
  if (Array.isArray(content)) {
    let text = "";
    let thinking = "";
    let otherText = "";
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block as { type?: unknown; text?: unknown; thinking?: unknown };
      if (b.type === "text" && typeof b.text === "string") {
        text += b.text;
        continue;
      }
      if (fallbackToThinking && b.type === "thinking" && typeof b.thinking === "string") {
        thinking += b.thinking;
        continue;
      }
      if (fallbackToAnyContent) {
        const extracted = extractAnyTextFromBlock(b);
        if (extracted) otherText += (otherText ? "\n" : "") + extracted;
      }
    }
    if (text.length > 0) return text;
    if (thinking.length > 0) return `${THINKING_ONLY_MARKER}\n${thinking}`;
    if (otherText.length > 0) return `${THINKING_ONLY_MARKER}\n${otherText}`;
  }

  return null;
}

/**
 * RF-220 v3: extracts the first non-empty string from a content-shaped object.
 * Priority: text > message > output > response.
 */
function extractTextLikeFromObject(obj: Record<string, unknown>): string | null {
  const fields = ["text", "message", "output", "response"] as const;
  for (const f of fields) {
    const v = obj[f];
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
}

/**
 * RF-220 v3: extracts the first non-empty string from top-level message fields.
 * Priority: text > message > output > response.
 *
 * Used as a fallback when msg.content is absent/empty/malformed but the
 * response carries the answer at the message envelope level (e.g. raw model
 * payloads from providers that bypass the standard content-block shape).
 */
/**
 * RF-220 v4: extracts the first non-empty string from top-level message fields.
 * Priority:
 *   0.75. Real-text fields (text/message/output/response) — no marker.
 *   0.85. Reasoning content fields (reasoning_content/reasoning/reasoning_text) — with marker.
 *   0.90. reasoning_details sanitized via whitelist — with marker (last resort).
 *
 * Used as a fallback when msg.content is absent/empty/malformed but the
 * response carries the answer at the message envelope level (e.g. raw model
 * payloads from providers that bypass the standard content-block shape,
 * especially opencode-go/deepseek-v4-* in reasoning-only mode).
 */
function extractFromTopLevelFields(msg: unknown): string | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;

  // Priority 0.75: real-text top-level fields (no marker).
  const textFields = ["text", "message", "output", "response"] as const;
  for (const f of textFields) {
    const v = m[f];
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }

  // RF-220 v4 Priority 0.85: reasoning top-level fields (with marker).
  for (const f of REASONING_TOP_LEVEL_FIELDS) {
    const v = m[f];
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length > 0) return `${THINKING_ONLY_MARKER}\n${trimmed}`;
    }
  }

  // RF-220 v4 Priority 0.90: reasoning_details sanitized (with marker, last resort).
  const sanitized = sanitizeReasoningDetails(m.reasoning_details);
  if (sanitized !== null) return `${THINKING_ONLY_MARKER}\n${sanitized}`;

  return null;
}

/**
 * Best-effort text extraction from any non-text block (ToolCall, unknown
 * types). Returns the most informative string representation possible,
 * preferring real string fields over JSON serialization of the whole block.
 *
 * Returns null when the block is empty / uninformative.
 */
function extractAnyTextFromBlock(block: Record<string, unknown>): string | null {
  // Special case: ToolCall — surface the function name + JSON-serialized args.
  if (block.type === "toolCall") {
    const name = typeof block.name === "string" ? block.name : null;
    const id = typeof block.id === "string" ? block.id : null;
    const args = block.arguments;
    let argsStr: string | null = null;
    if (args !== undefined && args !== null) {
      try {
        argsStr = JSON.stringify(args);
      } catch {
        argsStr = String(args);
      }
    }
    const parts: string[] = [];
    if (name) parts.push(`tool=${name}`);
    if (id) parts.push(`id=${id}`);
    if (argsStr) parts.push(`args=${argsStr}`);
    if (parts.length === 0) return null;
    return parts.join(" ");
  }
  // General case: when the block has only string fields, use a compact "k: v | k: v"
  // representation. When the block has ANY non-string value (number, boolean,
  // nested object, array), fall through to JSON serialization to capture
  // everything — otherwise numbers/booleans/objects would be silently dropped.
  const entries = Object.entries(block);
  const hasNonString = entries.some(([, v]) => typeof v !== "string");
  if (!hasNonString && entries.length > 0) {
    const stringFields = entries
      .filter(([, v]) => typeof v === "string" && (v as string).length > 0)
      .map(([k, v]) => `${k}: ${v}`)
      .join(" | ");
    if (stringFields) return stringFields;
  }
  // JSON-serialize the whole block when it has any keys (with any value types).
  if (entries.length > 0) {
    try {
      return JSON.stringify(block);
    } catch {
      return null;
    }
  }
  return null;
}

/** RF-NARR-LADDER-06: abort when either signal aborts (absent entries ignored). */
function joinSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  const AS = AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal };
  if (typeof AS.any === "function") return AS.any([a, b]);
  const c = new AbortController();
  if (a.aborted || b.aborted) c.abort();
  else for (const s of [a, b]) s.addEventListener("abort", () => c.abort(), { once: true });
  return c.signal;
}

/**
 * Primary backend (Route R): delegates to the host's modelRegistry, which
 * resolves credentials/OAuth/retries. Provider failures propagate as typed
 * errors — the REPL session stays alive (RNF-16).
 */
/** RF-3118: models that rejected a reasoning-off request (per provider/id, process lifetime). */
const reasoningMandatory = new Set<string>();
/** RF-3118: the reasoning budget used when a model refuses to run without reasoning. */
const MANDATORY_REASONING_BUDGET_TOKENS = 256;
const REASONING_MANDATORY_RE = /reasoning is mandatory|cannot be disabled|thinking (?:is )?(?:required|mandatory)/i;
function isReasoningMandatoryRejection(msg: unknown): boolean {
  const m = msg as { stopReason?: unknown; errorMessage?: unknown } | null;
  return m?.stopReason === "error" && typeof m.errorMessage === "string" && REASONING_MANDATORY_RE.test(m.errorMessage);
}
/** RF-3118 (tests): forget every remembered reasoning-mandatory model. */
export function resetReasoningMandatoryForTests(): void {
  reasoningMandatory.clear();
}

export function createHostRegistryBackend(
  registry: HostRegistryLike,
  model: Model<string>,
  sessionId?: string,
  toolLoop?: ToolLoopHooks,
): LLMBackend {
  const modelKey = reasoningModelKey(model);
  return {
    async complete(prompt: string, opts?: CompleteOptions): Promise<string> {
      // RF-NMCP-024: the narrative opt-out is decided per CALL, not per backend,
      // so one RLM instance serves both surfaces without doubling its budget.
      const allowTools = opts?.useTools !== false;
      // RF-NARR-AGNOSTIC-05: a capped call gets the reasoning room this model
      // showed it needs (maxTokens is the one control every provider obeys).
      const capped =
        typeof opts?.maxTokens === "number" && Number.isFinite(opts.maxTokens) && opts.maxTokens > 0;
      const narrative = opts?.thinkingBudgetTokens !== undefined || opts?.noThinking === true;
      // RF-3118: a model that rejected the reasoning-off request is asked at its lowest level.
      const buildFor = (wantOff: boolean) => {
        const budgetTokens =
          opts?.thinkingBudgetTokens ?? (opts?.noThinking === true && !wantOff ? MANDATORY_REASONING_BUDGET_TOKENS : undefined);
        const control: ReasoningControlKind = narrative
          ? reasoningControlFor(model, {
              noThinking: wantOff,
              ...(budgetTokens !== undefined ? { budgetTokens } : {}),
            }).kind
          : "none";
        // RF-NARR-AGNOSTIC-08: a reasoning model whose control cannot bound the
        // reasoning starts with the seed — one lease cannot pay a failed rung
        // plus its escalation.
        const seeded =
          capped &&
          !hasReasoningReserve(modelKey) &&
          (control === "floor" || control === "none") &&
          (model as { reasoning?: unknown }).reasoning === true;
        const learned = capped
          ? seeded
            ? REASONING_RESERVE_SEED_TOKENS
            : reasoningReserveFor(modelKey)
          : 0;
        const bound = opts?.maxCeilingTokens;
        const reserved =
          capped && typeof bound === "number" && Number.isFinite(bound)
            ? Math.min(learned, Math.max(0, Math.floor(bound) - (opts!.maxTokens as number)))
            : learned;
        const options = buildProviderOptions(
          joinSignals(opts?.signal, opts?.rungSignal),
          sessionId,
          resolveProviderSessionHeaders(model, sessionId),
          opts?.timeoutMs,
          capped ? (opts!.maxTokens as number) + reserved : opts?.maxTokens,
          // RF-NARR-AGNOSTIC-01: the budget is translated into the model's own API
          // vocabulary (reasoning-control.ts).
          budgetTokens,
          wantOff,
          // RF-NARR-REASON-01: the model gates its OWN reasoning options — an
          // unboundable model gets nothing on the wire.
          model,
        );
        return { control, reserved, options };
      };
      const wantOff = opts?.noThinking === true && !(modelKey !== undefined && reasoningMandatory.has(modelKey));
      let { control, reserved, options } = buildFor(wantOff);
      const messages: Context["messages"] = [{ role: "user", content: prompt, timestamp: Date.now() }];
      // RF-NMCP-024: skipping specs() keeps the 25 KB tool schema AND the
      // declaredTools() I/O (RF-NMCP-021/022) off every narrative call.
      const specs = toolLoop && allowTools ? await toolLoop.tools().catch(() => []) : [];
      const context: Context = {
        ...(opts?.system !== undefined ? { systemPrompt: opts.system } : {}),
        messages,
        ...(specs.length > 0
          ? {
              tools: specs.map((spec) => ({
                name: spec.name,
                description: spec.description,
                parameters: spec.parameters as never,
              })),
            }
          : {}),
      };
      const maxRounds = allowTools ? toolLoop?.maxRounds ?? DEFAULT_MAX_TOOL_ROUNDS : 0;
      let last: AssistantMessage | null = null;
      for (let round = 0; ; round += 1) {
        // Registry errors are NOT swallowed: they propagate to caller/budget/journal.
        last = await registry.complete(model, context, options);
        // RF-3118: "reasoning is mandatory ... cannot be disabled" — re-send once with reasoning on
        // and remember the model, so its next calls go straight to the reasoning request.
        if (round === 0 && wantOff && isReasoningMandatoryRejection(last)) {
          if (modelKey !== undefined) reasoningMandatory.add(modelKey);
          ({ control, reserved, options } = buildFor(false));
          last = await registry.complete(model, context, options);
        }
        const roundMeta = providerCallMeta(
          last,
          options,
          capped ? { control, reservedTokens: reserved } : undefined,
        );
        // RF-NARR-AGNOSTIC-03/05: learn from every capped round whose reasoning
        // the control could not shrink further (a `bounded` cut is the off
        // rung's job, RF-NARR-POOL-02).
        // RF-3110: an `off` call asked for NO reasoning — its observations never grow the reserve.
        if (capped && control !== "bounded" && control !== "off" && typeof options?.maxTokens === "number") {
          recordReasoningObservation(modelKey, {
            sentMaxTokens: options.maxTokens,
            ...(roundMeta.stopReason !== undefined ? { stopReason: roundMeta.stopReason } : {}),
            ...(roundMeta.usage?.reasoningTokens !== undefined
              ? { reasoningTokens: roundMeta.usage.reasoningTokens }
              : {}),
          }, reserved);
        }
        // RF-NARR-ACCT-01: report the provider's own accounting of this round.
        // The observer must never break the call, so a throwing observer is
        // swallowed here (the journal is observability, not the contract).
        try {
          opts?.onResponse?.(roundMeta);
        } catch {
          /* an observer never breaks the call */
        }
        // RF-NMCP-024: maxRounds 0 on the narrative path = single-shot, even if
        // the model still emits a toolCall block.
        const calls = toolLoop && round < maxRounds ? extractToolCalls(last) : [];
        if (calls.length === 0) break;
        messages.push(last);
        for (const call of calls) {
          let text: string;
          let ok = true;
          try {
            text = await toolLoop!.execute(call.name, call.arguments);
          } catch (err) {
            ok = false;
            text = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
          }
          toolLoop!.onRound?.({ round: round + 1, tool: call.name, ok });
          messages.push({
            role: "toolResult",
            toolCallId: call.id,
            toolName: call.name,
            isError: !ok,
            timestamp: Date.now(),
            content: [{ type: "text", text }],
          });
        }
      }
      return extractAssistantText(last!, {
        fallbackToThinking: opts?.fallbackToThinking,
        fallbackToAnyContent: opts?.fallbackToAnyContent,
      });
    },
  };
}

/**
 * RF-221: assembles the provider call options, omitting the whole object when no
 * option applies so the legacy no-options call shape is preserved verbatim.
 *
 * RF-NARR-PROBE-01: EXPORTED so the probe sends EXACTLY the shape the
 * narrative sends — a probe that builds its own request would measure a
 * different thing than the production path.
 */
export function buildProviderOptions(
  signal: AbortSignal | undefined,
  sessionId: string | undefined,
  headers: Record<string, string> | undefined,
  timeoutMs?: number,
  maxTokens?: number,
  thinkingBudgetTokens?: number,
  noThinking?: boolean,
  /** RF-NARR-REASON-01: the resolved model — its compat gates the reasoning options. */
  model?: unknown,
): Record<string, unknown> | undefined {
  const options: Record<string, unknown> = {};
  if (signal) options.signal = signal;
  if (headers) options.headers = headers;
  if (typeof sessionId === "string" && sessionId.length > 0) options.sessionId = sessionId;
  // RF-NARR-AGNOSTIC-01: the reasoning control in the model's OWN API
  // vocabulary (reasoning-control.ts). Sent only on a narrative call (a budget
  // or the off rung) so the legacy no-options shape is preserved.
  if (
    (typeof thinkingBudgetTokens === "number" && Number.isFinite(thinkingBudgetTokens) && thinkingBudgetTokens > 0) ||
    noThinking === true
  ) {
    Object.assign(
      options,
      reasoningControlFor(model, {
        noThinking: noThinking === true,
        ...(typeof thinkingBudgetTokens === "number" ? { budgetTokens: thinkingBudgetTokens } : {}),
      }).options,
    );
  }
  // RF-NMCP-025: only a finite, positive deadline is sent — 0/NaN keep the
  // legacy no-timeout call shape verbatim.
  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    options.timeoutMs = timeoutMs;
  }
  // RF-NARR-LAT: same rule — only a finite, positive budget is sent.
  if (typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0) {
    // RF-NARR-AGNOSTIC-02: never above the model's own output cap.
    const cap = (model as { maxTokens?: unknown } | undefined)?.maxTokens;
    options.maxTokens =
      typeof cap === "number" && Number.isFinite(cap) && cap > 0 ? Math.min(maxTokens, cap) : maxTokens;
  }
  return Object.keys(options).length > 0 ? options : undefined;
}

/** RF-NARR-AGNOSTIC-05: the per-model key of the learned reasoning reserve. */
function reasoningModelKey(model: unknown): string | undefined {
  if (!model || typeof model !== "object") return undefined;
  const m = model as { provider?: unknown; id?: unknown };
  return typeof m.id === "string" && m.id.length > 0
    ? `${typeof m.provider === "string" ? m.provider : "?"}/${m.id}`
    : undefined;
}

/**
 * Fake backend for tests (RNF-14: zero network in the suite). Scripted replies:
 * a function or a list consumed in order (the last one repeats).
 */
export function createFakeBackend(
  script: string[] | ((prompt: string, call: number) => string),
): LLMBackend & { calls: Array<{ prompt: string }> } {
  const calls: Array<{ prompt: string }> = [];
  const list = Array.isArray(script) ? script : null;
  const fn =
    typeof script === "function"
      ? script
      : (_p: string, i: number) => list![Math.min(i, list!.length - 1)]!;
  return {
    calls,
    async complete(prompt: string): Promise<string> {
      calls.push({ prompt });
      return fn(prompt, calls.length - 1);
    },
  };
}