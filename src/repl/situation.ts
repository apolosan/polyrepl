/**
 * RF-2003 / RF-2012 / RNF-2003: the [SITUATION]/[SITUACAO] sub-LLM capture.
 *
 * Mirrors `context.ts`: the RLM interprets the EXECUTION ENVIRONMENT of the current turn in natural
 * language (<= 2000 chars) and the result is published to `.agent/learning/situation.json`, which
 * `learning-v3.ts` renders as the [SITUATION] section and the Python side embeds into
 * ENVIRONMENT_UNIVERSE.
 *
 * Deliberately DIFFERENT from the pre-existing [ENV]/[AMBIENTE] section (runtime facts: lang, py,
 * ipykernel, rep, libs), which is never created, modified or replaced by this module. The [ENV] body
 * is passed to the prompt as CONTEXT ONLY.
 *
 * Degradation (RNF-2006): no sub-LLM, a generation failure or an unreadable answer all publish an
 * empty capture carrying a machine-readable reason — the turn never breaks.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { withLocaleDirective } from "../i18n/prompts.js";
import { type LocaleId } from "../i18n/index.js";
import { buildSituationFallback } from "./narrative-fallback.js";
import { narrativeBody, isReasoningOnlyNarrative } from "./narrative-text.js";
import {
  classifyDegradation,
  narrativeQuality,
  type NarrativeDegradationCause,
  type NarrativeQuality,
} from "./degradation-cause.js";

export const SITUATION_REL = path.join(".agent", "learning", "situation.json");
/**
 * D28: emitted (not called) when the turn carries no environment content — no
 * situation call starts, no stale file is presented as current, and the
 * recommendations refresh that needs a fresh situation is skipped. There is
 * no environment collection; the body stays empty until a caller provides one.
 */
export const SITUATION_EMPTY_ENV_NOTICE = "situation unavailable - no environment content this turn";
/** RNF-2003: same cap as [CONTEXT]. */
export const SITUATION_CAP = 1500;
/** Prompt-side cap for the runtime facts handed over as context (print-gating discipline). */
const PROMPT_ENV_CAP = 600;
const PROMPT_CONTEXT_CAP = 1200;
/** Prompt-side cap for the pre-script script evidence (print-gating discipline). */
const PROMPT_SCRIPT_CAP_SITUATION = 1500;

export interface SituationEvidence {
  /** The [ENV]/[AMBIENTE] body already rendered this turn (context only, never re-emitted). */
  envBody: string;
  /**
   * RF-NARR-OVERLAP-01: the SCRIPT of the current turn. The pre-script capture
   * knows the action but never its output; `ok` stays unset in that path.
   */
  script?: string;
  /** Rolling session context ([CONTEXT] general), when available. */
  contextGeneral?: string;
  /** Active REPL language. */
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell";
  /** 1-based turn counter, when known. */
  turn?: number;
  /** Whether the executed script succeeded. */
  ok?: boolean;
}

export interface SituationState {
  text: string;
  ts: string;
  section: "SITUATION";
  locale: LocaleId;
  degraded?: string;
}

export interface SituationResult {
  state: SituationState | null;
  llmUsed: boolean;
  notice?: string;
  /**
   * RF-NARR-CAUSE-01: the ONE typed cause of a degraded section. Absent when
   * the section is model-backed.
   */
  cause?: NarrativeDegradationCause;
  /** RF-NARR-LADDER-01: where the published body came from. */
  quality: NarrativeQuality;
}

/** Pure: the locale-aware prompt (RF-IO-09). Exported for tests. */
export function buildSituationPrompt(evidence: SituationEvidence, locale: LocaleId = "en-us"): string {
  const body = [
    "SITUATION CAPTURE - interpret the EXECUTION ENVIRONMENT of the current turn and describe it in",
    "natural language, exactly as the [CONTEXT] section describes the action.",
    "Cover: the state of the repository/working copy, recent failures",
    "or green results, open blockers, and anything that should change how the next action is chosen.",
    `Answer with plain prose only: no code fences, no lists, at most ${SITUATION_CAP} characters.`,
    "",
    `Active REPL language: ${evidence.language}.`,
    evidence.ok === undefined
      ? "Turn outcome: not known yet (the script is still running)."
      : `Turn outcome: ${evidence.ok === false ? "the script FAILED" : "the script succeeded"}.`,
    evidence.turn !== undefined ? `Turn: ${evidence.turn}.` : "",
    evidence.envBody
      ? `Runtime facts already reported by [ENV] (context only, do NOT repeat verbatim):\n${evidence.envBody.slice(0, PROMPT_ENV_CAP)}`
      : "",
    evidence.contextGeneral
      ? `Rolling context so far:\n${evidence.contextGeneral.slice(0, PROMPT_CONTEXT_CAP)}`
      : "",
    evidence.script
      ? `SCRIPT (the action being interpreted; its captured result is not available):\n${evidence.script.slice(0, PROMPT_SCRIPT_CAP_SITUATION)}`
      : "",
  ].filter((line) => line !== "");
  return withLocaleDirective(body.join("\n"), locale);
}

/** Pure: deterministic filter that removes sentences mentioning REPL runtime info
 * (kernel versions, ipykernel, library versions, "REPL Python/lua", "kernel 5.x.y")
 * from a narrative, preserving domain content. RF-2012/RF-DENY.
 *
 * Removes ENTIRE sentences containing the patterns; never returns substrings of a keep set.
 */
const _REPL_DENYLIST: RegExp[] = [
  // "ipykernel 7.3" or bare "ipykernel"
  /\bipykernel(?:\s+\d+\.\d+\.?\d*)?\b/gi,
  // "kernel 5.5.1"
  /\bkernel\s+\d+\.\d+\.?\d*/gi,
  // "REPL Python" / "REPL lua" (not "REPL Pythonic")
  /\bREPL\s+(?:python|lua|shell|bash|sh)\b(?!\w)/gi,
  // Shell surface parity (RF-SH-026): "Bash REPL" / "POSIX shell REPL" / "Shell REPL".
  /\b(?:Bash|POSIX\s+shell|Shell)\s+REPL\b/gi,
  // "SHREPL"
  /\bSHREPL\b/gi,
  // JS surface parity: "REPL de JavaScript" / "REPL ativo de JavaScript" / "REPL em
  // JavaScript" / "REPL JavaScript" / "REPL js" — the language-qualified runtime span
  // must go exactly as it does for python/lua, so the narrative stays operational.
  /\bREPL\b[^.;!?\n]{0,28}?\b(?:JavaScript|JS|js|Node\.js|node|nodejs)\b/gi,
  // "JavaScript REPL" / "JS REPL"
  /\b(?:JavaScript|JS)\s+REPL\b/gi,
  // "JSREPL"
  /\bJSREPL\b/gi,
  // "Node.js"
  /\bNode\.js\b/gi,
  // "bridge.mjs"
  /\bbridge\.mjs\b/gi,
  // "node 24.16.0" / "nodejs 20.11" — JS runtime binary + version (the Python mirror
  // already eats this via its generic "<token> <x.y.z>" rule).
  /\bnode(?:js)?\s+\d+\.\d+(?:\.\d+)*\b/gi,
  // "numpy 2.5.1" / "pandas 2.3" / etc. — eat the preceding token too
  /\b(?:numpy|pandas|torch|scipy|sympy|sklearn|libhub|scikit-learn)(?:[\s_-]\d+\.\d+\.?\d*)?\b/gi,
  // catch trailing numeric leftovers like ".5.1"
  /\.\d+\.\d+\.?\d*/g,
];

export function sanitizeSituation(raw: string | undefined | null): string {
  if (!raw) return "";
  let body = String(raw);
  for (const rx of _REPL_DENYLIST) {
    body = body.replace(rx, "");
  }
  body = body.replace(/\s+/g, " ").trim();
  // If nothing of business context remains after stripping REPL info, signal "no business context"
  return body;
}

/** Pure: strip fences/control chars, trim, cap, and run sanitizeSituation. */
export function normalizeSituation(raw: string | undefined | null): string {
  // RF-220: a reasoning-only answer is not an answer — return "" so the caller
  // takes its documented degradation path instead of publishing the model's
  // deliberation (which echoes the prompt).
  const accepted = narrativeBody(raw);
  if (accepted === "") return "";
  let body = accepted;
  body = body.replace(/^\s*```.*$/gm, "");
  body = body.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
  body = sanitizeSituation(body);
  return body.trim().slice(0, SITUATION_CAP);
}

/** Publish the situation record for the current project (atomic replace, 0600 file). */
export function writeSituation(projectRoot: string, state: SituationState): void {
  const target = path.join(projectRoot, SITUATION_REL);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    /* best effort (non-POSIX filesystems) */
  }
}

/**
 * Capture the environment interpretation. `llmQuery` is the per-turn RLM bridge (undefined when the
 * host has no model — graceful degradation, mirroring context.ts).
 */
export async function generateSituation(
  evidence: SituationEvidence,
  llmQuery: ((prompt: string) => Promise<string>) | undefined,
  locale: LocaleId = "en-us",
): Promise<SituationResult> {
  // RF-NARR-RES-04: a missing/failing sub-LLM NEVER leaves the section empty — the
  // notice carries the environment facts the turn already collected.
  const fallback = (reason: string, cause: NarrativeDegradationCause): SituationResult => ({
    state: null,
    llmUsed: llmQuery !== undefined,
    notice: buildSituationFallback({
      reason,
      envBody: evidence.envBody,
      contextGeneral: evidence.contextGeneral,
      language: evidence.language,
      turn: evidence.turn,
    }),
    cause,
    quality: narrativeQuality({ present: true, llmUsed: false }),
  });
  if (!llmQuery) {
    return fallback("situation unavailable - no sub-LLM", "no-model");
  }
  try {
    const prompt = buildSituationPrompt(evidence, locale);
    const raw = await llmQuery(prompt);
    const text = normalizeSituation(raw);
    if (text === "") {
      // RF-NARR-TRUNC-01: name the cause. A truncated (reasoning-only) answer
      // is NOT an empty answer, and the journal must tell the two apart.
      // RF-NARR-CAUSE-01: the typed cause says which one it was.
      return fallback(
        isReasoningOnlyNarrative(raw)
          ? "situation unavailable - sub-LLM returned reasoning only (answer truncated)"
          : "situation unavailable - empty answer",
        isReasoningOnlyNarrative(raw) ? "reasoning-only" : "provider",
      );
    }
    return {
      state: { text, ts: new Date().toISOString(), section: "SITUATION", locale },
      llmUsed: true,
      quality: narrativeQuality({ present: true, llmUsed: true }),
    };
  } catch (err) {
    // RF-NARR-CAUSE-01: a starved budget is NOT a provider outage.
    return fallback(
      `situation unavailable - ${err instanceof Error ? err.message : String(err)}`,
      classifyDegradation({ hasModel: true, error: err }),
    );
  }
}
