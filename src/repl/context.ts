// src/repl/context.ts — sub-LLM rolling session context for the [CONTEXT] section
// (RF-72..RF-76, RNF-22, RNF-23).
//
// An ACTION is one executed turn: [INPUT] (Lua script) + [OUTPUT] (captured
// result). Each action yields a SPECIFIC context (sub-LLM analysis of that
// single action). When a previous general context exists, a second sub-LLM
// call MERGES the new specific with the previous general into a new
// context_general. The envelope shows ONLY the general context, in plain
// user-facing language.
//
// Contexts live in AGENT_STATE.context {general, specific, turn, updated_at}
// (user decision 2026-08-28) and persist via the session snapshot (Memento).
//
// Design patterns (design-patterns MCP consultation 2026-08-28):
// - Prompt Chaining: specific analysis -> general merge (dependent subcalls).
// - Strategy: injected ContextLlmQuery (per-turn rlm.llmQuery in production).
// - Fallback: degradation never breaks the turn; previous general preserved;
//   explicit notices when no context can be produced.
// - Memento: AGENT_STATE snapshot carries the context across processes.

import { t, type LocaleId } from "../i18n/index.js";
import { NarrativeDeadlineExceededError, type NarrativeDeadline } from "./narrative-deadline.js";
// RF-74 (envelope integrity): the generated text is normalised with the SAME
// fence-line + control-char strip the [SITUATION] path uses — a fence line inside
// the body would close the [CONTEXT] fence early and swallow the following sections.
import { normalizeSituation } from "./situation.js";
import { narrativeBody, isReasoningOnlyNarrative } from "./narrative-text.js";
import { parseContextReadOutputViaCoreSync } from "../wasm/sync-ops.js";
/** RNF-22: hard cap for any context (specific or general), in chars. */
export const CONTEXT_CAP = 1500;
/** Prompt evidence caps — bound subcall size (print-gating discipline). */
const PROMPT_SCRIPT_CAP = 4000;
const PROMPT_OUTPUT_CAP = 4000;

export interface ActionEvidence {
  /** The script that was executed ([INPUT]) — Lua or Python per active mode. */
  input: string;
  /** The captured output ([OUTPUT]). */
  output: string;
  /** Whether execution succeeded. */
  ok: boolean;
  /** Error message when ok=false. */
  error?: string;
  /** Turn duration in milliseconds. */
  durationMs: number;
}

export interface AgentContextState {
  /** Rolling general context — the only text shown in [CONTEXT]. */
  general: string;
  /** Latest action-specific context. */
  specific: string;
  /** Number of context updates so far (1-based). */
  turn: number;
  /** ISO-8601 UTC timestamp of this update. */
  updated_at: string;
}

export interface PreviousContext {
  general: string;
  turn: number;
}

export interface ContextResult {
  /** New state to persist, or null when generation was impossible (RF-76). */
  state: AgentContextState | null;
  /** True when a merge subcall produced the general (RF-73). */
  merged: boolean;
  /** True when at least one sub-LLM call succeeded. */
  llmUsed: boolean;
  /** Explicit degradation notice (RF-76), when applicable. */
  notice?: string;
}

/** Injected sub-LLM call (Strategy seam; the per-turn rlm.llmQuery in production). */
export type ContextLlmQuery = (prompt: string) => Promise<string>;

const NOTICE_NO_LLM = "(context unavailable — sub-LLM not active this turn)";

/**
 * RF-UX-CTX: is this [CONTEXT] body a DEGRADATION NOTICE rather than a
 * narrative? The learner pipeline falls back to the notice when the sub-LLM
 * could not produce a context (RF-76). A notice must NOT be promoted to the
 * collapsed preview's main content — it carries no information about the
 * action, so the frame keeps its metadata summary instead.
 *
 * Every notice shape starts with "(context " (unavailable / merge failed);
 * a real narrative is prose and never wrapped in parentheses.
 */
export function isContextDegradationNotice(body: string): boolean {
  const text = body.trim();
  return text.startsWith("(context ") && text.endsWith(")");
}

function cap(text: string, max: number): string {
  return text.length <= max
    ? text
    : text.slice(0, max) + `\n… [+${text.length - max} chars cut from prompt evidence]`;
}

/** Hard cap applied to generated contexts (RNF-22) — silent slice, no annotation. */
function capContext(text: string): string {
  return text.length <= CONTEXT_CAP ? text : text.slice(0, CONTEXT_CAP);
}

/** RF-94/RF-204 (JS surface) + RF-JR-93/RF-LP-93: backend language under analysis. */
export type ContextLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

/** Display name + fence tag per backend language (single source of truth). */
function languageProfile(language: ContextLanguage): { name: string; fence: string } {
  if (language === "python") return { name: "Python", fence: "python" };
  if (language === "js") return { name: "JavaScript", fence: "javascript" };
  if (language === "julia") return { name: "Julia", fence: "julia" };
  if (language === "lisp") return { name: "Common Lisp", fence: "lisp" };
  if (language === "shell") return { name: "POSIX shell", fence: "bash" };
  return { name: "Lua", fence: "lua" };
}

/** Build the SPECIFIC-analysis prompt for one action. */
export function buildSpecificPrompt(
  action: ActionEvidence,
  /** RF-94: language hint for the INPUT label + prompt fence. Default "lua". */
  language: ContextLanguage = "lua",
  /** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
  uiLocale?: LocaleId,
): string {
  const { name, fence } = languageProfile(language);
  const scriptLabel = `${name} script`;
  const fenceOpen = "```" + fence;
  return [
    `You are the session-context narrator for an AI coding agent driving a ${name} REPL.`,
    "Analyze the single ACTION below and explain, in plain user-facing language,",
    "what the agent is actually DOING (intent + effect), so a non-technical",
    "requester following the session understands it.",
    "",
    "ACTION EVIDENCE",
    `- status: ${action.ok ? "ok" : "error"}`,
    ...(action.ok ? [] : [`- error: ${action.error ?? "unknown"}`]),
    `- duration_ms: ${action.durationMs}`,
    "",
    `INPUT (${scriptLabel}, may be truncated)`,
    fenceOpen,
    cap(action.input, PROMPT_SCRIPT_CAP),
    "```",
    "",
    "OUTPUT (may be truncated)",
    "```text",
    cap(action.output, PROMPT_OUTPUT_CAP),
    "```",
    "",
    "RULES",
    `- At most ${CONTEXT_CAP} characters. Short, succinct, enriching.`,
    `- ${t("context.prompt.specific.languageDirective", undefined, uiLocale)}`,
    "- Say what is being done and why it matters; name concrete files/results when relevant.",
    "- No preamble, no closing remarks — output the context text only.",
  ].join("\n");
}

/** Build the GENERAL-merge prompt: new specific + previous general -> new general. */
export function buildGeneralPrompt(
  specific: string,
  previousGeneral: string,
  /** RF-204: language hint — the narrator framing must match the active backend. */
  language: ContextLanguage = "lua",
  /** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
  uiLocale?: LocaleId,
): string {
  return [
    `You are the session-context narrator for an AI coding agent driving a ${languageProfile(language).name} REPL.`,
    "Merge the NEW SPECIFIC CONTEXT (latest action) into the PREVIOUS GENERAL",
    "CONTEXT, producing a NEW general context: a coherent running narrative of",
    "what the agent has been doing across the session, in plain user-facing",
    "language for a non-technical requester.",
    "",
    "NEW SPECIFIC CONTEXT (latest action)",
    "```text",
    cap(specific, CONTEXT_CAP),
    "```",
    "",
    "PREVIOUS GENERAL CONTEXT",
    "```text",
    cap(previousGeneral, CONTEXT_CAP),
    "```",
    "",
    "RULES",
    `- At most ${CONTEXT_CAP} characters. Short, succinct, enriching.`,
    `- ${t("context.prompt.merge.languageDirective", undefined, uiLocale)}`,
    "- Keep the thread: what was done before + what just happened + where it is heading.",
    "- Drop stale detail that no longer matters; never invent actions not in evidence.",
    "- No preamble, no closing remarks — output the new general context only.",
  ].join("\n");
}

/**
 * Run the context pipeline for one action (RF-72/RF-73).
 *
 * Exactly one subcall when no previous general exists; at most two otherwise
 * (RNF-23). Degradation (RF-76): no llmQuery or a failed specific analysis
 * yields null state + notice; a failed merge degrades the general to the
 * current specific with a notice (freshest state wins over stale history).
 *
 * D29: with no previous general the valid new specific is promoted LOCALLY
 * (no merge call); a failed specific never becomes a valid general.
 * D33: when `deadline` is present, no call starts once it expired and both
 * calls run bounded by its remaining time; expiry degrades to the documented
 * budget notice instead of throwing.
 */
export async function generateContext(
  action: ActionEvidence,
  prev: PreviousContext | null,
  llmQuery?: ContextLlmQuery,
  now: () => Date = () => new Date(),
  /** RF-94: language hint forwarded to buildSpecificPrompt. Default "lua". */
  language: ContextLanguage = "lua",
  /** RF-IO-15: UI locale forwarded to both prompt builders. Default = English. */
  uiLocale?: LocaleId,
  /** D33: shared narrative deadline — bounds both subcalls, forbids late starts. */
  deadline?: NarrativeDeadline,
): Promise<ContextResult> {
  if (!llmQuery || deadline?.expired()) {
    return {
      state: null,
      merged: false,
      llmUsed: false,
      notice: !llmQuery ? NOTICE_NO_LLM : "(context unavailable — narrative budget exceeded)",
    };
  }
  const runQuery = (phase: string, prompt: string): Promise<string> =>
    deadline ? deadline.run(phase, () => llmQuery(prompt)) : llmQuery(prompt);
  let specific: string;
  try {
    const raw = await runQuery("context.specific", buildSpecificPrompt(action, language, uiLocale));
    specific = capContext(normalizeSituation(raw.trim()));
    // RF-220: a reasoning-only answer carries no context — degrade, never publish
    // the model's deliberation as the [CONTEXT] body.
    if (specific === "") {
      return {
        state: null,
        merged: false,
        llmUsed: false,
        // RF-NARR-TRUNC-02: name the cause (truncated inside the reasoning
        // phase vs an answer that carried no text at all).
        notice: isReasoningOnlyNarrative(raw)
          ? "(context unavailable — sub-LLM returned reasoning only; answer truncated)"
          : "(context unavailable — sub-LLM returned no text content)",
      };
    }
  } catch (err) {
    if (err instanceof NarrativeDeadlineExceededError) {
      return {
        state: null,
        merged: false,
        llmUsed: false,
        notice: "(context unavailable — narrative budget exceeded)",
      };
    }
    const reason = err instanceof Error ? err.message : String(err);
    return {
      state: null,
      merged: false,
      llmUsed: false,
      notice: `(context unavailable — sub-LLM generation failed: ${reason})`,
    };
  }
  let general = specific;
  let merged = false;
  let notice: string | undefined;
  if (prev) {
    // D29: without a previous general the specific above is already the
    // general — no merge call starts. A failed specific returned early, so a
    // failed analysis can never be promoted to a valid general.
    if (deadline?.expired()) {
      notice = "(context merge failed — showing current action only: narrative budget exceeded)";
    } else {
      try {
        const rawMerge = await runQuery("context.merge", buildGeneralPrompt(specific, prev.general, language, uiLocale));
        const mergedBody = capContext(normalizeSituation(rawMerge.trim()));
        if (mergedBody === "") {
          // RF-220: keep the specific body instead of blanking the rolling context.
          notice = isReasoningOnlyNarrative(rawMerge)
            ? "(context merge failed — showing current action only: sub-LLM returned reasoning only)"
            : "(context merge failed — showing current action only: no text content)";
        } else {
          general = mergedBody;
          merged = true;
        }
      } catch (err) {
        if (err instanceof NarrativeDeadlineExceededError) {
          notice = "(context merge failed — showing current action only: narrative budget exceeded)";
        } else {
          const reason = err instanceof Error ? err.message : String(err);
          notice = `(context merge failed — showing current action only: ${reason})`;
        }
      }
    }
  }
  return {
    state: { general, specific, turn: prev ? prev.turn + 1 : 1, updated_at: now().toISOString() },
    merged,
    llmUsed: true,
    ...(notice !== undefined ? { notice } : {}),
  };
}

/**
 * RF-75: Lua snippet that reads AGENT_STATE.context back to the host.
 * Prints "<base64 general>\n<turn>" when present; prints nothing otherwise.
 */
export function buildContextReadSnippet(): string {
  return [
    "local c = AGENT_STATE.context",
    'if type(c) == "table" and type(c.general) == "string" then',
    '  print(text.base64_encode(c.general) .. "\\n" .. tostring(c.turn or 0))',
    "end",
  ].join("\n");
}

/**
 * RF-75: Lua snippet that writes AGENT_STATE.context. Payloads are base64 so
 * arbitrary context text (quotes, newlines, `]]`) is injection-safe.
 */
export function buildContextWriteSnippet(state: AgentContextState): string {
  const g = Buffer.from(state.general, "utf8").toString("base64");
  const s = Buffer.from(state.specific, "utf8").toString("base64");
  return [
    "AGENT_STATE.context = {",
    `  general = text.base64_decode("${g}"),`,
    `  specific = text.base64_decode("${s}"),`,
    `  turn = ${state.turn},`,
    `  updated_at = "${state.updated_at}",`,
    "}",
  ].join("\n");
}

/** Parse the read-snippet output back into a PreviousContext (null when absent). */
export function parseContextReadOutput(output: string): PreviousContext | null {
  // RF-WASM-10: the WASM core owns the read-back parsing when it is warm.
  const viaCore = parseContextReadOutputViaCoreSync(output);
  if (viaCore !== null) return viaCore as unknown as PreviousContext;
  const trimmed = output.trim();
  if (trimmed === "") return null;
  const [b64, turnStr] = trimmed.split("\n");
  const general = Buffer.from(b64 ?? "", "base64").toString("utf8");
  if (general === "") return null;
  return { general, turn: Number.parseInt(turnStr ?? "0", 10) || 0 };
}

/**
 * RF-75 (JS surface): JS snippet that reads AGENT_STATE.context back to the host.
 *
 * Prints ONE JSON frame (single physical line) when a general exists; prints
 * nothing otherwise. The body ends with an `if` BLOCK so the bridge
 * return-injection (RF-798) stays inert — a trailing value expression would leak
 * a phantom line into [OUTPUT].
 */
export function buildJsContextReadSnippet(): string {
  return [
    "const __ctx = AGENT_STATE.context;",
    'if (__ctx && typeof __ctx === "object" && typeof __ctx.general === "string" && __ctx.general !== "") {',
    '  console.log(JSON.stringify({ general: __ctx.general, turn: typeof __ctx.turn === "number" ? __ctx.turn : 0 }));',
    "}",
  ].join("\n");
}

/**
 * RF-75 (JS surface): JS snippet that writes AGENT_STATE.context.
 *
 * The payload is a JSON object literal: JSON.stringify escapes quotes,
 * backslashes and control characters, so arbitrary context text (newlines,
 * backticks, `${`, `]]`, emoji) is injection-safe. The trailing `;` keeps the
 * bridge return-injection inert (RF-798) — an assignment would otherwise be
 * returned as the turn value.
 */
export function buildJsContextWriteSnippet(state: AgentContextState): string {
  return `AGENT_STATE.context = ${JSON.stringify(state)};`;
}

/**
 * RF-75 (JS surface): parse the read-snippet output back into a PreviousContext.
 *
 * Scans from the LAST line backwards so decoration around the frame cannot
 * shadow it; any line that is not a JSON object with a non-empty `general`
 * string is ignored (RNF-24 fail-safe). Returns null when no frame is present.
 */
export function parseJsContextReadOutput(output: string): PreviousContext | null {
  const lines = output.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object") continue;
    const general = (parsed as { general?: unknown }).general;
    if (typeof general !== "string" || general === "") continue;
    const rawTurn = (parsed as { turn?: unknown }).turn;
    const turn = typeof rawTurn === "number" && Number.isFinite(rawTurn) ? rawTurn : 0;
    return { general, turn };
  }
  return null;
}

// ============================================================================
// RF-JR-93 / RF-LP-93: [CONTEXT] read/write snippets for the Julia and SBCL
// backends. The context document is transported as a BASE64-encoded JSON string
// so arbitrary generated text (quotes, backslashes, `$`, newlines) can never
// break the language literal. Readers return the JSON frame as the turn value;
// the host parses it with parseJsContextReadOutput (same JSON shape).
// ============================================================================

export function buildJuliaContextReadSnippet(): string {
  return [
    '__ctx = get(AGENT_STATE, "context", nothing)',
    '__ctx isa AbstractString && !isempty(__ctx) ? __ctx : nothing',
  ].join("\n");
}

export function buildJuliaContextWriteSnippet(state: AgentContextState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64");
  return `AGENT_STATE["context"] = String(base64decode("${payload}")); nothing`;
}

export function buildSbclContextReadSnippet(): string {
  return [
    '(let ((__ctx (state-get "context")))',
    '  (if (and __ctx (stringp __ctx) (> (length __ctx) 0)) __ctx nil))',
  ].join("\n");
}

export function buildSbclContextWriteSnippet(state: AgentContextState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64");
  return `(state-set "context" (base64-decode-string "${payload}"))`;
}

// ============================================================================
// RF-SH-026/RF-SH-027 (SHREPL parity): [CONTEXT] read/write snippets for the
// POSIX shell backend. The context document is transported as a JSON string in
// AGENT_STATE["context"] (same frame as Julia/SBCL, parsed by
// parseJsContextReadOutput). The write payload is base64-encoded in Node so
// arbitrary generated text (quotes, backslashes, `$`, newlines) cannot break
// the shell word splitting or expand anything inside the literal.
// ============================================================================

export function buildShellContextReadSnippet(): string {
  return [
    'if [ -n "${AGENT_STATE[context]:-}" ]; then',
    '  printf \'%s\\n\' "${AGENT_STATE[context]}"',
    "fi",
  ].join("\n");
}

export function buildShellContextWriteSnippet(state: AgentContextState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64");
  return `AGENT_STATE[context]=$(printf '%s' '${payload}' | base64 -d 2>/dev/null || printf '%s' '${payload}' | base64 -D 2>/dev/null)`;
}

// ============================================================================
// RF-W5: sub-LLM prompt builder that accepts an optional MirrorSnapshot.
// When a snapshot is provided, the prompt carries a [MIRROR] tag with the
// sessionId, revision, and a one-line summary per block. Absent snapshot =
// backward-compatible: the [MIRROR] tag is omitted.
// ============================================================================
export interface BuildContextPromptOpts {
  /** When provided, surface a one-line [MIRROR] tag with block headers. */
  mirrorSnapshot?: {
    readonly meta: { readonly sessionId: string; readonly revision: number };
    readonly headers: ReadonlyArray<{ readonly index: number; readonly role: string; readonly id: string; protected: boolean }>;
  };
}

/**
 * Build the prompt that will be sent to the sub-LLM for [CONTEXT] generation.
 * The function is pure (string-in / string-out) and backward-compatible: when
 * `opts.mirrorSnapshot` is undefined, the prompt does NOT include a [MIRROR]
 * tag, preserving the pre-CLM behaviour byte-for-byte.
 */
export function buildContextPrompt(
  evidence: { input: string; output: string; ok: boolean; error?: string },
  opts: BuildContextPromptOpts = {},
): string {
  const out = evidence.output.length > 4000
    ? evidence.output.slice(0, 4000) + "\n[truncated]"
    : evidence.output;
  const inp = evidence.input.length > 4000
    ? evidence.input.slice(0, 4000) + "\n[truncated]"
    : evidence.input;
  const ok = evidence.ok ? "ok" : `error: ${evidence.error ?? "unknown"}`;
  const lines: string[] = [];
  lines.push(`[INPUT] ${inp}`);
  lines.push(`[OUTPUT] ${out}`);
  lines.push(`[STATUS] ${ok}`);
  if (opts.mirrorSnapshot) {
    const s = opts.mirrorSnapshot;
    lines.push(`[MIRROR] sessionId=${s.meta.sessionId} revision=${s.meta.revision} blocks=${s.headers.length}`);
    for (const h of s.headers) {
      lines.push(`  [${h.index}] ${h.role} (${h.id}${h.protected ? ", protected" : ""})`);
    }
  }
  lines.push(`[TASK] produce a one-paragraph context_general describing the action above, max 2000 chars.`);
  return lines.join("\n");
}
