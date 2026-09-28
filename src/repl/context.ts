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
import { sanitizeSituation } from "./situation.js";
/** RNF-22: hard cap for any context (specific or general), in chars. */
export const CONTEXT_CAP = 2000;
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

function cap(text: string, max: number): string {
  return text.length <= max
    ? text
    : text.slice(0, max) + `\n… [+${text.length - max} chars cut from prompt evidence]`;
}

/** Hard cap applied to generated contexts (RNF-22) — silent slice, no annotation. */
function capContext(text: string): string {
  return text.length <= CONTEXT_CAP ? text : text.slice(0, CONTEXT_CAP);
}

/** Build the SPECIFIC-analysis prompt for one action. */
export function buildSpecificPrompt(
  action: ActionEvidence,
  /** RF-94: language hint for the INPUT label + prompt fence. Default "lua". */
  language: "lua" | "python" = "lua",
  /** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
  uiLocale?: LocaleId,
): string {
  const scriptLabel = language === "python" ? "Python script" : "Lua script";
  const fenceOpen = "```" + language;
  return [
    `You are the session-context narrator for an AI coding agent driving a ${language === "python" ? "Python" : "Lua"} REPL.`,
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
  language: "lua" | "python" = "lua",
  /** RF-IO-15: UI locale for the language directive. Default = English (back-compat). */
  uiLocale?: LocaleId,
): string {
  return [
    `You are the session-context narrator for an AI coding agent driving a ${language === "python" ? "Python" : "Lua"} REPL.`,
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
 */
export async function generateContext(
  action: ActionEvidence,
  prev: PreviousContext | null,
  llmQuery?: ContextLlmQuery,
  now: () => Date = () => new Date(),
  /** RF-94: language hint forwarded to buildSpecificPrompt. Default "lua". */
  language: "lua" | "python" = "lua",
  /** RF-IO-15: UI locale forwarded to both prompt builders. Default = English. */
  uiLocale?: LocaleId,
): Promise<ContextResult> {
  if (!llmQuery) {
    return { state: null, merged: false, llmUsed: false, notice: NOTICE_NO_LLM };
  }
  let specific: string;
  try {
    specific = capContext(sanitizeSituation((await llmQuery(buildSpecificPrompt(action, language, uiLocale))).trim()));
  } catch (err) {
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
    try {
      general = capContext(sanitizeSituation((await llmQuery(buildGeneralPrompt(specific, prev.general, language, uiLocale))).trim()));
      merged = true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      notice = `(context merge failed — showing current action only: ${reason})`;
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
  const trimmed = output.trim();
  if (trimmed === "") return null;
  const [b64, turnStr] = trimmed.split("\n");
  const general = Buffer.from(b64 ?? "", "base64").toString("utf8");
  if (general === "") return null;
  return { general, turn: Number.parseInt(turnStr ?? "0", 10) || 0 };
}
