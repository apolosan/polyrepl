// src/repl/reflection-stages.ts
//
// RF-NARR-SPLIT-01..03: the [REFLECTION] split (I3b, owner decision 2026-11-10).
//
// Every [REFLECTION] sub-section reads [INPUT] only, EXCEPT [reinforcement]
// which reads [INPUT] + [OUTPUT]. So the section runs in TWO stages:
//
//   stage A (pre-script)  the 9 prose axes from the script alone — the call is
//                         in flight while the script executes;
//   stage B (post-script) ONLY the [reinforcement] verdict, from the script
//                         plus the captured output.
//
// Degradation rules (plan I3b): a stage B failure yields prose WITHOUT a score
// (a fabricated score never reaches the learner — RF-NARR-SCORE-01 holds); a
// stage A failure yields the deterministic evidence body with the stage B
// score riding it — the verdict is never published alone.
import { formatActionLine } from "./action-line.js";
import { normalizeReflectionAnalysis } from "./normalize-reflection.js";
import { CATALOGS, t, type LocaleId } from "../i18n/index.js";
import { narrativeBody, isReasoningOnlyNarrative } from "./narrative-text.js";
import {
  classifyDegradation,
  narrativeQuality,
  type NarrativeDegradationCause,
} from "./degradation-cause.js";
import { buildReflectionFallback } from "./narrative-fallback.js";
import {
  clampReinforcementScore,
  reflectionScriptLabel,
  type ReflectionInput,
  type ReflectionResult,
} from "./reflection.js";

/** The stage A prompt marker (tests classify calls by it). */
const STAGE_A_MARKER = "REFLECTION STAGE A";
/** The stage B prompt marker (tests classify calls by it). */
const STAGE_B_MARKER = "REINFORCEMENT VERDICT";
/** Prompt-side cap for the script evidence (bytes discipline mirrors reflection.ts). */
const PROMPT_SCRIPT_CAP = 1500;
const PROMPT_OUTPUT_CAP = 1500;
/** Safety cap on the merged body (mirrors reflection.ts ANALYSIS_CAP). */
const ANALYSIS_CAP = 4000;
/** RF-SF-02: the longest UTF-8 byte prefix of `text`. */
function utf8Prefix(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  let used = 0;
  let out = "";
  for (const ch of text) {
    const size = Buffer.byteLength(ch, "utf8");
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out;
}

/** The [reinforcement] markers the active locale accepts (canonical first). */
function reinforcementMarkers(uiLocale?: LocaleId): string[] {
  const markers = ["[reinforcement]"];
  if (uiLocale !== undefined) {
    const localized = CATALOGS[uiLocale]?.["subsection.marker.reinforcement"];
    if (typeof localized === "string" && localized.length > 0) markers.push(`[${localized}]`);
  }
  return markers;
}

/** The marker the ACTIVE locale PUBLISHES (localized when configured, else the canonical one). */
function reinforcementMarker(uiLocale?: LocaleId): string {
  if (uiLocale !== undefined) {
    const localized = CATALOGS[uiLocale]?.["subsection.marker.reinforcement"];
    if (typeof localized === "string" && localized.length > 0) return `[${localized}]`;
  }
  return "[reinforcement]";
}

/** Drop every line carrying the [reinforcement] axis (stage A never emits it). */
function stripReinforcementAxis(text: string, uiLocale?: LocaleId): string {
  const markers = reinforcementMarkers(uiLocale);
  return text
    .split("\n")
    .filter((line) => !markers.some((m) => line.includes(m)))
    .join("\n");
}

/** Build the stage A prompt: the 9 prose axes from [INPUT] ONLY. */
export function buildStageAPrompt(
  inp: ReflectionInput,
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua",
  uiLocale?: LocaleId,
): string {
  const languageLabel =
    language === "python" ? "Python"
    : language === "js" ? "JavaScript"
    : language === "julia" ? "Julia"
    : language === "lisp" ? "Common Lisp"
    : language === "shell" ? "POSIX shell"
    : "Lua";
  return [
    `You are the execution-reflection analyst for one ${languageLabel} REPL agent turn.`,
    STAGE_A_MARKER + " — the script is still RUNNING; its output is NOT available yet.",
    "Write the prose body of the [REFLECTION] section from the script evidence below.",
    "",
    "SCRIPT EVIDENCE",
    `- script_bytes: ${inp.scriptBytes}`,
    "",
    "SCRIPT (may be truncated)",
    "```" + (language === "shell" ? "bash" : language),
    utf8Prefix(inp.input, PROMPT_SCRIPT_CAP),
    "```",
    "",
    "RULES",
    "- Every question and statement MUST be spontaneous and grounded in the script above; generic boilerplate is forbidden.",
    // RF-3124: all seven 5W2H axes, short — a verbose answer outlives the stage A lease on reasoning providers.
    "- ALWAYS cover the seven 5W2H axes, once each, IN THIS EXACT ORDER: what, who, when, where, why, how, how_much; when the script gives little evidence for an axis, ask what is missing.",
    "- Add simplify and prohibition (in that order, after how_much) only when the script clearly warrants them.",
    "- Brevity: each finding is ONE question of at most 20 words, on a single line.",
    '- Format: one finding per line, numbered and axis-tagged: "N. [axis] text".',
    "- RF-205 (question format): write every finding as a QUESTION ending in \"?\", oriented toward problem-solving (root cause, evidence evaluation, gaps, regressions), citing concrete artifacts from the script.",
    "- Do NOT emit a [reinforcement] line and do NOT emit any score: the verdict is a separate stage that runs after the output is captured.",
    // RF-3113: the prose follows the active UI locale (Restriction 13 carve-out).
    uiLocale === undefined || uiLocale === "en-us"
      ? "- At most 8 findings. American English only. No preamble, no closing remarks."
      : "- At most 8 findings. Write in the language of the active UI locale. No preamble, no closing remarks.",
    ...(uiLocale !== undefined
      ? (() => {
          const localized = (CATALOGS[uiLocale] ?? {}) as Record<string, string | undefined>;
          const names = ["what", "who", "when", "where", "why", "how", "how_much", "simplify", "prohibition"]
            .map((a) => localized[`subsection.marker.${a}`])
            .filter((s): s is string => typeof s === "string" && s.length > 0);
          return names.length > 0
            ? [`- Use the active UI locale markers [${names.join("], [")}] for the subsection titles; canonical English axis names stay accepted.`]
            : [];
        })()
      : []),
  ].join("\n");
}

export interface ReflectionStageA {
  /** The normalized prose body (no [reinforcement] axis). */
  analysis: string;
  llmUsed: boolean;
  /** The ONE typed cause when the stage degraded. */
  cause?: NarrativeDegradationCause;
  /** RF-3123: the prose was reused from an identical earlier script (no sub-LLM call). */
  cached?: boolean;
}

/** Stage A: the prose axes from [INPUT] only (pre-script). */
export async function generateReflectionStageA(
  inp: ReflectionInput,
  llmQuery?: (prompt: string) => Promise<string>,
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua",
  uiLocale?: LocaleId,
): Promise<ReflectionStageA> {
  const fallback = (reason: string, cause: NarrativeDegradationCause): ReflectionStageA => ({
    analysis: `(analysis unavailable — ${reason})\n(prose axes unavailable — the [REFLECTION] prose stage was degraded this turn)`,
    llmUsed: false,
    cause,
  });
  if (!llmQuery) return fallback("sub-LLM not active this turn", "no-model");
  try {
    const raw = (await llmQuery(buildStageAPrompt(inp, language, uiLocale))).trim();
    const body = narrativeBody(raw);
    if (body === "") {
      return fallback(
        isReasoningOnlyNarrative(raw)
          ? "sub-LLM returned reasoning only (answer truncated)"
          : "sub-LLM returned an empty answer",
        isReasoningOnlyNarrative(raw) ? "reasoning-only" : "provider",
      );
    }
    const normalized = stripReinforcementAxis(normalizeReflectionAnalysis(body, uiLocale), uiLocale).trim();
    if (normalized === "") {
      return fallback("sub-LLM produced no prose axes", "provider");
    }
    return { analysis: normalized, llmUsed: true };
  } catch (err) {
    return {
      analysis: `(analysis unavailable — sub-LLM generation failed: ${err instanceof Error ? err.message : String(err)})`,
      llmUsed: false,
      cause: classifyDegradation({
        hasModel: true,
        error: err,
        carriedCause: (err as { firstCause?: unknown }).firstCause as string | undefined,
      }),
    };
  }
}

/** Build the stage B prompt: ONLY the [reinforcement] verdict from [INPUT]+[OUTPUT]. */
export function buildStageBPrompt(
  inp: ReflectionInput,
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua",
  uiLocale?: LocaleId,
): string {
  const marker = reinforcementMarker(uiLocale);
  return [
    STAGE_B_MARKER + " — the script finished and its output is captured.",
    `Produce ONLY the ${marker} verdict line for the [REFLECTION] section (RF-206).`,
    "",
    "TURN EVIDENCE",
    `- status: ${inp.ok ? "ok" : "error"}`,
    ...(inp.ok ? [] : [`- error: ${inp.error ?? "unknown"}`]),
    `- duration_ms: ${inp.durationMs}`,
    `- output_bytes: ${inp.outputBytes}`,
    "",
    "SCRIPT (may be truncated)",
    "```" + (language === "shell" ? "bash" : language),
    utf8Prefix(inp.input, PROMPT_SCRIPT_CAP),
    "```",
    "",
    "OUTPUT (may be truncated)",
    "```text",
    utf8Prefix(inp.output, PROMPT_OUTPUT_CAP),
    "```",
    "",
    "RULES",
    `- Output EXACTLY ONE line: "1. ${marker} <a brief grounded statement> [score: ±N]" with the score an integer in [-10, +10].`,
    "- The statement MUST be grounded in the script and its output; generic boilerplate is forbidden.",
    "- No prose axes, no other lines, no preamble, no closing remarks.",
  ].join("\n");
}

export interface ReflectionStageB {
  /** The model's [reinforcement] line (clamped), when produced. */
  reinforcementLine?: string;
  llmUsed: boolean;
  /** The ONE typed cause when the stage degraded. */
  cause?: NarrativeDegradationCause;
}

/**
 * RF-3115: the model's score, from the canonical `[score: ±N]` or a `score: N` / `Score = N` /
 * `score: N/10` phrasing. A number WITHOUT the score keyword is never read as a score
 * (RF-NARR-SCORE-01: nothing is invented).
 */
const SCORE_FORMS: readonly RegExp[] = [
  /\[\s*score\s*:\s*([+-]?\d+)\s*(?:\/\s*10)?\s*\]/i,
  /\bscore\s*[*_]{0,2}\s*[:=]\s*[*_]{0,2}\s*([+-]?\d+)(?:\s*\/\s*10)?/i,
];

const CANONICAL_SCORE_RE = /\[score:\s*[+-]?\d+\]/;

function scoreOf(line: string): { score: number; rest: string } | undefined {
  for (const form of SCORE_FORMS) {
    const m = form.exec(line);
    if (m) return { score: Number.parseInt(m[1]!, 10), rest: line.replace(m[0], " ") };
  }
  return undefined;
}

/** Extract the model's [reinforcement] verdict in canonical form; a line without a score is no verdict. */
function extractReinforcementLine(raw: string, uiLocale?: LocaleId): string | undefined {
  const markers = reinforcementMarkers(uiLocale);
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("```"));
  const isMarked = (l: string): boolean =>
    markers.some((m) => l.replace(/[*_]/g, "").includes(m)) || /^[\W\d]*reinforcement\s*[*_]{0,2}\s*:/i.test(l);
  // The marked line wins; otherwise the first scored line (the marker is re-added, never the score).
  const candidates = [...lines.filter(isMarked), ...lines.filter((l) => !isMarked(l))];
  for (const line of candidates) {
    const found = scoreOf(line);
    if (found === undefined) continue;
    // The canonical `[score: ±N]` form is published VERBATIM (the model's own text and spacing);
    // only the other phrasings are rebuilt into it.
    if (CANONICAL_SCORE_RE.test(line)) {
      const body = line.replace(/^\d+\.\s*/, "");
      return isMarked(line) ? `1. ${body}` : `1. ${reinforcementMarker(uiLocale)} ${body}`;
    }
    const statement = found.rest
      .replace(/^\s*(?:\d+[.)]|[-*•])\s+/, "")
      .replace(/[*_]{2,}/g, "")
      .replace(/\[[^\]]*\]/g, (tag) => (markers.some((m) => tag.replace(/[*_]/g, "") === m) ? " " : tag))
      .replace(/^\s*reinforcement\s*:/i, " ")
      .replace(/\s+/g, " ")
      .trim();
    const sign = found.score >= 0 ? "+" : "";
    return `1. ${reinforcementMarker(uiLocale)} ${statement} [score:${sign}${found.score}]`.replace(/\s+\[score/, " [score");
  }
  return undefined;
}

/** Stage B: ONLY the [reinforcement] verdict from [INPUT] + [OUTPUT] (post-script). */
export async function generateReflectionStageB(
  inp: ReflectionInput,
  llmQuery?: (prompt: string) => Promise<string>,
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua",
  uiLocale?: LocaleId,
): Promise<ReflectionStageB> {
  if (!llmQuery) return { reinforcementLine: undefined, llmUsed: false, cause: "no-model" };
  try {
    const raw = (await llmQuery(buildStageBPrompt(inp, language, uiLocale))).trim();
    if (isReasoningOnlyNarrative(raw)) {
      return { reinforcementLine: undefined, llmUsed: false, cause: "reasoning-only" };
    }
    const line = extractReinforcementLine(raw, uiLocale);
    if (line === undefined) {
      return { reinforcementLine: undefined, llmUsed: false, cause: "provider" };
    }
    return { reinforcementLine: clampReinforcementScore(line), llmUsed: true };
  } catch (err) {
    return {
      reinforcementLine: undefined,
      llmUsed: false,
      cause: classifyDegradation({
        hasModel: true,
        error: err,
        carriedCause: (err as { firstCause?: unknown }).firstCause as string | undefined,
      }),
    };
  }
}

/**
 * RF-NARR-ENUM-03: number the verdict as the item after the last numbered prose
 * axis (`7. [simplificar]` → `8. [reforco]`), whatever number the model gave it.
 */
function continueEnumeration(prose: string, verdict: string): string {
  let last = 0;
  for (const line of prose.split("\n")) {
    const m = /^(\d+)\.\s/.exec(line);
    if (m) last = Number(m[1]);
  }
  return `${last + 1}. ${verdict.replace(/^\d+\.\s*/, "")}`;
}

/**
 * Merge stage A + stage B into the [REFLECTION] result (RF-205/RF-206 hold;
 * the deterministic action line is rendered exactly once by formatReflection).
 */
export function mergeReflectionStages(
  stageA: ReflectionStageA,
  stageB: ReflectionStageB,
  inp: ReflectionInput,
  uiLocale?: LocaleId,
  /** RF-3112: the backend that ran the script (the action line names it). */
  language: StageLanguage = "lua",
): ReflectionResult {
  const scriptLabel = reflectionScriptLabel(language, inp.actionKind);
  const actionSummary = formatActionLine({ label: scriptLabel, ok: inp.ok, inputBytes: inp.scriptBytes, outputBytes: inp.outputBytes, durationMs: inp.durationMs });
  if (stageA.llmUsed) {
    const tail =
      stageB.reinforcementLine !== undefined
        ? continueEnumeration(stageA.analysis, stageB.reinforcementLine)
        : `(${stageBNotice(stageB.cause, uiLocale)})`;
    const analysis = `${stageA.analysis}\n${tail}`;
    return {
      ok: inp.ok,
      actionSummary,
      analysis:
        analysis.length <= ANALYSIS_CAP ? analysis : `${analysis.slice(0, ANALYSIS_CAP)}\n… [analysis truncated]`,
      llmUsed: true,
      ...(stageB.reinforcementLine === undefined && stageB.cause !== undefined
        ? { cause: stageB.cause }
        : {}),
      quality: narrativeQuality({ present: true, llmUsed: true }),
    };
  }
  // Stage A degraded: the deterministic evidence body with the stage B score
  // riding it — the verdict is NEVER published alone.
  const base = buildReflectionFallback({
    reason: t(
      "notice.reflection.analysis_unavailable",
      { cause: causeLabel(stageA.cause ?? "provider", uiLocale) },
      uiLocale,
    ),
    status: inp.ok ? "ok" : "error",
    durationMs: inp.durationMs,
    bytes: inp.scriptBytes,
    outputBytes: inp.outputBytes,
    stateDiff: "none",
    actionLine: actionSummary,
    language,
  });
  // RF-3116: the 5W2H content survives as deterministic questions (bullets: RF-NARR-ENUM-02 keeps
  // the verdict as the only numbered line).
  const withAxes = `${base}\n${renderDeterministicAxes(inp, language, uiLocale)}`;
  const analysis =
    stageB.reinforcementLine !== undefined ? `${withAxes}\n${stageB.reinforcementLine}` : withAxes;
  return {
    ok: inp.ok,
    actionSummary,
    analysis,
    llmUsed: false,
    ...(stageA.cause !== undefined ? { cause: stageA.cause } : {}),
    quality: narrativeQuality({ present: true, llmUsed: false }),
  };
}

/**
 * RF-3116: deterministic 5W2H questions derived ONLY from the turn evidence (script text, status,
 * error, sizes) — nothing is inferred beyond what the script shows. Canonical 5W2H order.
 */
const DET_CALL_SKIP = new Set(["if", "for", "while", "switch", "catch", "function", "return", "elseif", "foreach"]);
export function deterministicReflectionAxes(
  inp: ReflectionInput,
  _language: StageLanguage = "lua",
): Array<{ axis: "what" | "where" | "why" | "how" | "how_much"; vars: Record<string, string | number> }> {
  const lines = inp.input.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const statement = Array.from(lines[0] ?? "").slice(0, 80).join("");
  const paths = [...new Set([...inp.input.matchAll(/['"`]([^'"`\s]*\/[^'"`\s]+|[^'"`\s/]+\.[A-Za-z0-9]{1,8})['"`]/g)].map((m) => m[1]!))].slice(0, 3);
  const calls = [...new Set([...inp.input.matchAll(/\b([A-Za-z_][\w.]*)\s*\(/g)].map((m) => m[1]!).filter((c) => !DET_CALL_SKIP.has(c)))].slice(0, 4);
  const out: ReturnType<typeof deterministicReflectionAxes> = [
    { axis: "what", vars: { statement, status: inp.ok ? "ok" : "error", durationMs: Math.trunc(inp.durationMs) } },
  ];
  if (paths.length > 0) out.push({ axis: "where", vars: { paths: paths.join(", ") } });
  if (!inp.ok) out.push({ axis: "why", vars: { error: Array.from(inp.error ?? "unknown").slice(0, 120).join("") } });
  if (calls.length > 1) out.push({ axis: "how", vars: { calls: calls.join(", ") } });
  out.push({ axis: "how_much", vars: { inputBytes: Math.trunc(inp.scriptBytes), outputBytes: Math.trunc(inp.outputBytes) } });
  return out;
}

function renderDeterministicAxes(inp: ReflectionInput, language: StageLanguage, uiLocale?: LocaleId): string {
  return deterministicReflectionAxes(inp, language)
    .map(({ axis, vars }) => {
      const marker = t(`subsection.marker.${axis}`, axis, uiLocale);
      return `- [${marker}] ${t(`reflection.det.${axis}`, vars, uiLocale)}`;
    })
    .join("\n");
}

/** RF-IO-15: the localized name of one typed degradation cause. */
function causeLabel(cause: NarrativeDegradationCause | string, uiLocale?: LocaleId): string {
  return t(`degradation.cause.${cause}`, String(cause), uiLocale);
}

function stageBNotice(cause: NarrativeDegradationCause | undefined, uiLocale?: LocaleId): string {
  if (cause === "reasoning-only") {
    return t("notice.reflection.verdict.reasoning_only", undefined, uiLocale);
  }
  if (cause === "budget") return t("notice.reflection.verdict.budget", undefined, uiLocale);
  return t("notice.reflection.verdict.failed", undefined, uiLocale);
}

type StageLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
