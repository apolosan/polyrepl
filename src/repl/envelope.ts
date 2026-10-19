// RF-06: per-turn audit envelope — model [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END].
// Order follows AGENTS.md §10, restriction 11.
//
// [INPUT] is wrapped in a language-matched fence (RF-202: ```lua for Lua turns,
// ```python for Python turns) so the Markdown component (renderResult) calls the
// correct syntax highlighter; [OUTPUT] is rendered as a fenced plain-text block
// (`text`) — it is runtime output, not executable code.
//
// Previous versions wrapped [OUTPUT] in a Lua long comment (--[[ ... ]]).
// That escape was unsound (a `]]` in the agent output would close the comment)
// and broke copy/paste. The fenced `text` block is portable and safe.
import { t, CATALOGS as _CATALOGS_LABELS } from "../i18n/index.js";

/** S14 (RF-736): hard budget for the [ENV] body, measured in bytes. */
export const ENV_MAX_BYTES = 240;

export interface EnvelopeInput {
  /** RF-2003: [SITUATION] body (RLM interpretation of the execution environment, <= 2000 chars). */
  situation?: string;
  /** RF-2008: [RECOMMENDED_ACTIONS] body (top-K pairs + advisory notice). */
  recommendedActions?: string;
  env: {
    /** S14: optional `libs=` segment (already sanitized by libs-segment.ts). */
    libs?: string; lua: string; rep: string; polyrepl: string } | { lang: "python"; py: string; ipykernel: string; jc: string; zmq: string; rep: string; polyrepl: string } | { lang: "js"; node: string; rep: string; polyrepl: string } | { lang: "julia"; node: string; rep: string; polyrepl: string } | { lang: "lisp"; node: string; rep: string; polyrepl: string } | { lang: "shell"; bash: string; node: string; rep: string; polyrepl: string };
  stateKeys: string[];
  agentVersion: number;
  input: string;
  output: string;
  /** RF-66: optional one-shot helper catalog text rendered between [ENV] and [STATE]. */
  helpers?: string;
  /** RF-NMCP-010: optional one-shot [MCP] body (native MCP servers/call convention). */
  mcp?: string;
  /** Optional execution reflection (P4E-style [REFLECTION] section). */
  reflection?: string;
  /** RF-74: rolling session context — context_general only, plain user-facing language. */
  context?: string;
  /**
   * RF-160/RF-164/RF-166: optional [SUBTASKS] section payload. When supplied
   * AND the `tasks` array is non-empty, the builder renders a [SUBTASKS]
   * section between [ENV] (or [HELPERS] when present) and [STATE], carrying
   * the structured decomposition plan and (optionally) the dispatch summaries.
   */
  subtasks?: EnvelopeSubtasks;
  /** RF-616: body of the [LEARNING] section; absent when the learner has no card yet. */
  learning?: string;
  dump?: 
    | {
      ok: true;
      path: string;
      bytes: number;
      keyCount: number;
      /** RF-XLANG-04: canonical cross-REPL merge report (absent when unused). */
      shared?: { path: string; keys: number; removed?: number } | { path: string; error: string };
    }
    | { ok: false; reason: string };
}
export interface EnvelopeSection {
  /** Section marker label (e.g. "ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"). */
  label: "ENV" | "MCP" | "HELPERS" | "SITUATION" | "SUBTASKS" | "LEARNING" | "STATE" | "INPUT" | "RECOMMENDED_ACTIONS" | "OUTPUT" | "REFLECTION" | "CONTEXT" | "DUMP" | "END";
  /** Markdown body for this section (no surrounding fence). */
  body: string;
  /** Optional syntax hint for fenced code blocks (e.g. "lua", "text"). */
  lang?: string;
}
export interface EnvelopeSubtasks {
  /** RF-160/RF-161: structured Subtask list (canonical order via orderSubtasks). */
  tasks: Array<{ title: string; kind: "trunk" | "branch" | "individual"; mode: "parallel" | "sequential" }>;
  /** RF-166: true when the decomposition was anchored to a previous [CONTEXT]. */
  contextAnchored?: boolean;
  /** RF-165: optional one-line summaries from each non-trunk subagent. */
  summaries?: string[];
  /** RF-162: tasks that were queued (>3 total). */
  queued?: Array<{ title: string; kind: "trunk" | "branch" | "individual"; mode: "parallel" | "sequential" }>;
  /** Optional explicit degradation notice (RNF-27). */
  notice?: string;
}

const FENCE_LUA = "\x60\x60\x60lua";
const FENCE_PYTHON = "\x60\x60\x60python";
const FENCE_JS = "\x60\x60\x60javascript";
const FENCE_BASH = "\x60\x60\x60bash";
// RF-JR-91 / RF-LP-91: julia/lisp REPLs fence the [INPUT] source so Markdown
// renderers apply the correct syntax highlight. Previously only lua/python/js/
// bash were known — julia/lisp fell through to ```text and the input body
// rendered as plain monospace (no language tag, no per-language colour).
const FENCE_JULIA = "\x60\x60\x60julia";
const FENCE_LISP = "\x60\x60\x60lisp";
const FENCE_TEXT = "\x60\x60\x60text";
const FENCE_CLOSE = "\x60\x60\x60";

/**
 * RF-330-b / RF-348: every envelope section has a canonical English label
 * (the parser always uses canonical) AND a per-locale translation (the
 * renderer uses the translation). The parser must therefore recognize any
 * localized form and resolve it back to canonical.
 *
 * This constant is the canonical list of envelope labels. The reverse-map
 * (built once at module load via buildCanonicalLabelMap()) maps every known
 * localized variant — across every entry of CATALOGS — back to its canonical
 * English key. Used by parseEnvelopeSections + sectionBody so the parser
 * works regardless of which UI locale the envelope was rendered under.
 */
export const ENVELOPE_CANONICAL_LABELS = [
  "ENV", "MCP", "HELPERS", "SUBTASKS", "LEARNING", "STATE", "INPUT", "OUTPUT",
  "REFLECTION", "CONTEXT", "DUMP", "END",
] as const;

/**
 * Lazy-built reverse-map: localized label -> canonical English label.
 * Built by scanning every locale catalog once. O(n) build, O(1) lookup.
 */
let _canonicalLabelMap: Map<string, string> | null = null;
function buildCanonicalLabelMap(): Map<string, string> {
  const map = new Map<string, string>();
  // Object.keys() widens to string; cast through unknown to recover the
  // locale-keyed record without losing type narrowing on the inner value.
  const catalogs = _CATALOGS_LABELS as unknown as Record<string, Record<string, string>>;
  for (const canonical of ENVELOPE_CANONICAL_LABELS) {
    for (const locale of Object.keys(catalogs)) {
      const localized = catalogs[locale]?.[`env.section.${canonical}`];
      if (typeof localized === "string") {
        map.set(localized, canonical);
      }
    }
  }
  // Always register the canonical labels too — they self-map. This keeps
  // the parser stable even when the catalogs array is empty (e.g. before
  // _setCatalogsForParser has been called).
  for (const canonical of ENVELOPE_CANONICAL_LABELS) {
    map.set(canonical, canonical);
  }
  return map;
}

/**
 * RF-77 + RF-IO-14 + RF-IO-14-LOCALE/MARKER/SWITCH: REFLECTION_NOTICE is
 * locale-aware via `t("reflection.notice")`, which auto-resolves to the
 * active UI locale (en-us -> `[notice] The previous questions...`,
 * pt-br -> `[aviso] As perguntas anteriores...`). NO module-load cache and
 * NO `globalThis.__RF_NOTICE_CACHE__` — those masked locale switches after
 * the first call. Call this function (or `t("reflection.notice")` directly)
 * every time you need the current notice text.
 *
 * The legacy `REFLECTION_NOTICE` constant has been removed; callers must
 * invoke `getReflectionNotice()` to get the current notice (see `buildEnvelope`
 * usage at line ~189).
 */
export function getReflectionNotice(): string {
  // No cache: must reflect the active locale on every call.
  // No fallback to a hardcoded `.en` suffix: the active locale is authoritative.
  return t("reflection.notice");
}

/**
 * Build a Markdown-flavoured envelope as a sequence of sections.
 *
 * The Markdown renderer in pi-tui turns ```lua blocks into syntax-highlighted
 * code (via cli-highlight exposed by highlightCode from pi-coding-agent);
 * ```text blocks render as monospace plain text.
 */
export function buildEnvelope(input: EnvelopeInput): string {
  return buildEnvelopeSections(input).map(renderSection).join("\n\n");
}

/**
 * RF-XLANG-04: optional [DUMP] segment describing the canonical cross-REPL
 * merge. Returns "" when no merge information exists, keeping the legacy
 * dump body byte-identical for every other backend.
 */
function sharedSegment(
  shared?: { path: string; keys: number; removed?: number } | { path: string; error: string },
): string {
  if (!shared) return "";
  if ("error" in shared) return ` shared=ERROR ${shared.error}`;
  const removed = shared.removed && shared.removed > 0 ? ` removed=${shared.removed}` : "";
  return ` shared=${shared.path} keys=${shared.keys}${removed}`;
}
/** Decompose an envelope into sections. Useful for structured rendering/tests. */
export function buildEnvelopeSections(input: EnvelopeInput): EnvelopeSection[] {
  // RF-320: cap the displayed key list at MAX_DISPLAY_KEYS so a large AGENT_STATE
  // does not pollute the [PYREPL] / [LUAREPL] envelope output. The total
  // count is preserved unchanged; a trailing "..." confirms visually that more
  // keys exist. The host still sees the full count for downstream consumers.
  const MAX_DISPLAY_KEYS = 50;
  const keysAll = input.stateKeys;
  const displayKeys = keysAll.length > MAX_DISPLAY_KEYS ? keysAll.slice(0, MAX_DISPLAY_KEYS) : keysAll;
  const ellipsis = keysAll.length > MAX_DISPLAY_KEYS ? "..." : "";
  const keysStr = displayKeys.length > 0 ? `${displayKeys.join(", ")}${ellipsis ? ", " + ellipsis : ""} ` : "";
  const stateBody =
    `AGENT_STATE keys: ${keysStr}(${keysAll.length} entries, AGENT_VERSION=${input.agentVersion})`;
  const baseEnvBody =
    "lua" in input.env
      ? `lua=${input.env.lua} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : input.env.lang === "js"
      ? `lang=${input.env.lang} node=${input.env.node} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : input.env.lang === "julia"
      ? `lang=${input.env.lang} node=${input.env.node} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : input.env.lang === "lisp"
      ? `lang=${input.env.lang} node=${input.env.node} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : input.env.lang === "shell"
      ? `lang=${input.env.lang} bash=${input.env.bash} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : `lang=${input.env.lang} py=${input.env.py} ipykernel=${input.env.ipykernel} jc=${input.env.jc} zmq=${input.env.zmq} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`;
  // S14 (RF-736): the library segment is OPTIONAL and budgeted — it must never crowd out the runtime
  // facts above it. If it does not fit, it is dropped rather than truncated mid-token.
  const libsSegment =
    "libs" in input.env && typeof input.env.libs === "string" && input.env.libs !== ""
      ? ` libs=${input.env.libs}`
      : "";
  const envBody =
    baseEnvBody.length + libsSegment.length <= ENV_MAX_BYTES ? `${baseEnvBody}${libsSegment}` : baseEnvBody;
  const dumpBody = input.dump
    ? input.dump.ok
      ? `path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}${sharedSegment(input.dump.shared)}`
      : `ERROR ${input.dump.reason}`
    : "";
  const sections: EnvelopeSection[] = [
    { label: "ENV", body: envBody, lang: "text" },
  ];
  // RF-NMCP-010: one-shot [MCP] section right after [ENV]; absent when the
  // gate is closed so the legacy envelope stays byte-identical (audit P-09).
  if (input.mcp !== undefined) {
    sections.push({ label: "MCP", body: input.mcp || "(mcp surface unavailable)", lang: "text" });
  }
  if (input.helpers !== undefined) {
    sections.push({
      label: "HELPERS",
      body: input.helpers || "(helpers catalog unavailable)",
      lang: "text",
    });
  }
  // RF-2003: [SITUATION] between [HELPERS] and [SUBTASKS], only when captured.
  if (input.situation !== undefined && input.situation !== "") {
    sections.push({ label: "SITUATION", body: input.situation, lang: "text" });
  }
  // RF-164: [SUBTASKS] between [HELPERS] and [STATE], only when there is at least one task.
  if (input.subtasks && input.subtasks.tasks.length > 0) {
    sections.push({
      label: "SUBTASKS",
      body: buildSubtasksBody(input.subtasks),
      lang: "text",
    });
  }
  // RF-616: [LEARNING] between [SUBTASKS] and [STATE] — the learner's status is read BEFORE the
  // model plans the turn, and it is additive: without a card the canonical order is unchanged.
  if (input.learning !== undefined) {
    sections.push({ label: "LEARNING", body: input.learning, lang: "text" });
  }
  sections.push(
    { label: "STATE", body: stateBody, lang: "text" },
    // RF-202: the fence language MUST follow the active backend — a hardcoded
    // "lua" here made every Python turn render as Lua (the recurring "invokes
    // the Lua REPL" complaint was this lie; routing was already correct).
    { label: "INPUT", body: input.input,
      // RF-SH-025 + SHREPL_PLAN: shell/bash REPL maps to the "bash" fence language
      // (Markdown convention) so snippets render with bash syntax highlighting in TUI / logs.
      lang: "lua" in input.env ? "lua"
        : input.env.lang === "js" ? "javascript"
        : input.env.lang === "julia" ? "julia"
        : input.env.lang === "lisp" ? "lisp"
        : input.env.lang === "shell" ? "bash"
        : "python" },
    ...(input.recommendedActions !== undefined && input.recommendedActions !== ""
      ? [{ label: "RECOMMENDED_ACTIONS" as const, body: input.recommendedActions, lang: "text" as const }]
      : []),
    { label: "OUTPUT", body: input.output, lang: "text" },
    ...(input.reflection !== undefined ? [{ label: "REFLECTION" as const, body: `${input.reflection}\n\n${getReflectionNotice()}`, lang: "text" as const }] : []),
    ...(input.context !== undefined ? [{ label: "CONTEXT" as const, body: input.context, lang: "text" as const }] : []),
    ...(input.dump ? [{ label: "DUMP" as const, body: dumpBody, lang: "text" as const }] : []),
    { label: "END", body: "", lang: undefined },
  );
  return sections;
}
/**
 * RF-330-b / RF-348: localized label for the rendered `## [HEADER]` line.
 * The parser (parseEnvelopeSections + sectionBody) still uses the CANONICAL
 * English `section.label` for robustness; only the rendered header switches
 * to the active UI locale via t(`env.section.${label}`).
 */
function renderSection(section: EnvelopeSection): string {
  // Use the localized label at render time, falling back to the canonical
  // label when the locale catalog has no entry (the en-us catalog has all
  // canonical labels, so this fallback only kicks in for unknown labels).
  const displayLabel = t(`env.section.${section.label}`);
  const header = `## [${displayLabel}]`;
  if (!section.body) return header;
  const fence =
    section.lang === "lua"
      ? FENCE_LUA
      : section.lang === "python"
      ? FENCE_PYTHON
      : section.lang === "javascript"
      ? FENCE_JS
      : section.lang === "bash"
      ? FENCE_BASH
      : section.lang === "julia"
      ? FENCE_JULIA
      : section.lang === "lisp"
      ? FENCE_LISP
      : FENCE_TEXT;
  return `${header}\n${fence}\n${section.body}\n${FENCE_CLOSE}`;
}
/**
 * RF-164: build the [SUBTASKS] section body. Renders each task as
 * "<title>  [<kind>/<mode>]" and adds contextual markers (context-anchored,
 * queue overflow count, optional summaries, optional notice).
 */
export function buildSubtasksBody(s: EnvelopeSubtasks): string {
  const lines: string[] = [];
  // RNF-28: enforce canonical ordering (trunk first, branches before individuals,
  // parallel before sequential within each kind) regardless of input order.
  const ordered = orderTasksForEnvelope(s.tasks);
  // Plan header
  lines.push(`plan (${ordered.length} task${ordered.length === 1 ? "" : "s"}${s.contextAnchored ? ", context-anchored" : ""}):`);
  // Each task on its own line
  for (const t of ordered) {
    lines.push(`  - ${t.title}  [${t.kind}/${t.mode}]`);
  }
  // Optional summaries (RF-165) — aligned to dispatch order
  if (s.summaries && s.summaries.length > 0) {
    lines.push("");
    lines.push("subagent dispatch:");
    for (const sum of s.summaries) {
      lines.push(`  - ${sum}`);
    }
  }
  // Queue overflow (RF-162)
  if (s.queued && s.queued.length > 0) {
    lines.push("");
    lines.push(`queued: ${s.queued.length} task${s.queued.length === 1 ? "" : "s"} (await next free subagent)`);
  }
  // Degradation notice (RNF-27)
  if (s.notice) {
    lines.push("");
    lines.push(s.notice);
  }
  return lines.join("\n");
}

/**
 * RNF-28 (envelope variant): canonical ordering for [SUBTASKS] rendering.
 * Same rules as the orchestrator's orderSubtasks: trunk first; branches
 * before individuals; within a kind, parallel-mode ahead of sequential-mode;
 * stable ASCII tiebreak on title for full determinism.
 */
function orderTasksForEnvelope(
  tasks: ReadonlyArray<{ title: string; kind: "trunk" | "branch" | "individual"; mode: "parallel" | "sequential" }>,
): Array<{ title: string; kind: "trunk" | "branch" | "individual"; mode: "parallel" | "sequential" }> {
  const rankKind = (k: "trunk" | "branch" | "individual"): number =>
    k === "trunk" ? 0 : k === "branch" ? 1 : 2;
  const rankMode = (m: "parallel" | "sequential"): number =>
    m === "parallel" ? 0 : 1;
  return [...tasks].sort((a, b) => {
    const rk = rankKind(a.kind) - rankKind(b.kind);
    if (rk !== 0) return rk;
    const rm = rankMode(a.mode) - rankMode(b.mode);
    if (rm !== 0) return rm;
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
  });
}

/**
 * RF-59: collapsed TUI frame — a compact whole-frame summary of an envelope.
 *
 * Collapsing the luarepl tool result must shrink the ENTIRE frame to a few
 * lines (same as other pi tools), not merely truncate section bodies. The
 * summary surfaces one line per dimension: environment ([ENV] body),
 * AGENT_STATE (key count + AGENT_VERSION), [INPUT]/[OUTPUT] line counts,
 * [DUMP] status, and an expand hint. Display-only helper — the full envelope
 * stays in content/details and in the model context (never altered here).
 *
 * RF-330-b / RF-348: the regex now matches accented characters (pt-br labels
 * like `[AMBIENTE]`, `[SAÍDA]`, `[REFLEXÃO]`) and resolves them to canonical
 * English via the reverse-map. This keeps parseEnvelopeSections / sectionBody
 * stable across all UI locales.
 */
const SECTION_MARKER = /^##\s*(\[[A-ZÀ-ÖØ-Ý]+\])/;
const FENCE = "```";
interface ParsedSection {
  label: string;
  body: string[];
}
function parseEnvelopeSections(envelope: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let cur: ParsedSection | undefined;
  // Lazy-init the reverse-map on first parser call.
  if (_canonicalLabelMap === null) _canonicalLabelMap = buildCanonicalLabelMap();
  for (const line of envelope.split("\n")) {
    const m = line.match(SECTION_MARKER);
    if (m) {
      // `rawLabel` is the bracket-wrapped localized label, e.g. "[AMBIENTE]".
      // Strip the brackets so we can look it up in the reverse-map, whose
      // keys are bare canonical-or-localized labels without brackets.
      const rawLabel = m[1]!;
      const bareLabel = rawLabel.replace(/^\[/, "").replace(/\]$/, "");
      const canonical = _canonicalLabelMap.get(bareLabel) ?? bareLabel;
      cur = { label: canonical, body: [] };
      sections.push(cur);
    } else if (cur) {
      cur.body.push(line);
    }
  }
  return sections;
}
/** Body lines of a section, excluding fence lines and blank padding. */

/**
 * Body lines of a section, excluding fence lines and blank padding.
 *
 * RF-330-b: `section.label` is the canonical English form WITHOUT the bracket
 * wrapper (e.g. "ENV"), so we compare against the bare label here.
 */
function sectionBody(sections: ParsedSection[], label: string): string[] {
  const sec = sections.find((s) => s.label === label);
  if (!sec) return [];
  return sec.body.filter((l) => l.trim().length > 0 && !l.startsWith(FENCE));
}
export function buildCollapsedPreview(
  envelope: string,
  /** RF-93: active REPL tool's language. Default "lua" for backward compatibility. */
  language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua",
): string {
  const sections = parseEnvelopeSections(envelope);
  if (sections.length === 0) return envelope;
  const envLine = sectionBody(sections, "ENV")[0] ?? "";
  const stateBody = sectionBody(sections, "STATE")[0] ?? "";
  const stateMatch = stateBody.match(/\((\d+) entries, AGENT_VERSION=(\d+)\)/);
  const stateSummary = stateMatch
    ? `${stateMatch[1]} keys (AGENT_VERSION=${stateMatch[2]})`
    : stateBody;
  const inputLines = sectionBody(sections, "INPUT").length;
  const outputLines = sectionBody(sections, "OUTPUT").length;
  const reflectionLines = sectionBody(sections, "REFLECTION").length;
  const contextLines = sectionBody(sections, "CONTEXT").length;
  // RF-JR-91 / RF-LP-91: header reflects the ACTIVE backend. Each non-Lua
  // backend has its own tag; falling back to LUAREPL for an unknown language
  // used to silently mislabel Julia/Lisp/JS turns as Lua, which made the
  // collapsed preview look identical to a Lua turn and confused the agent.
  const header =
    language === "js"
      ? "## [JSREPL]"
      : language === "python"
      ? "## [PYREPL]"
      : language === "julia"
      ? "## [JULIAREPL]"
      : language === "lisp"
      ? "## [LISPREPL]"
      : language === "shell"
      ? "## [SHREPL]"
      : "## [LUAREPL]";
  // RF-164: SUBTASKS count surfaced in the collapsed preview when the section is present.
  // RF-330-b: section.label is the bare canonical English form (no brackets).
  const subtaskSection = sections.find((s) => s.label === "SUBTASKS");
  // body is an array of lines (per parseEnvelopeSections); join to match the body string.
  const subtaskBody = Array.isArray(subtaskSection?.body)
    ? subtaskSection!.body.join("\n")
    : (subtaskSection?.body ?? "");
  const subtaskMatch = subtaskBody.match(/plan \((\d+) tasks?\b/);
  const subtaskCount = subtaskMatch ? subtaskMatch[1] : null;
  const subtaskSummary = subtaskCount ? ` · SUBTASKS: ${subtaskCount} task${subtaskCount === "1" ? "" : "s"}` : "";
  return [
    header,
    envLine,
    `STATE: ${stateSummary} · INPUT: ${inputLines} ln · OUTPUT: ${outputLines} ln · REFLECTION: ${reflectionLines} ln · CONTEXT: ${contextLines} ln${subtaskSummary}`,
    "_ctrl+o to expand — full envelope preserved in model context_",
  ].join("\n");
}


// RF-308 + audit patch P-03: [INTELLIGENCE] envelope section. Optional,
// between [STATE] and [INPUT], hard-capped at 600 chars. When the cap is
// exceeded, a truncation marker is appended on a single line.
export const INTELLIGENCE_CAP_CHARS = 600;

export interface IntelligenceSection {
  advice: {
    missing_imports: string[];
    risk_flags: string[];
    suggested_helpers: string[];
  };
}

export function renderIntelligenceSection(
  payload: IntelligenceSection | null,
  options: { flagOn: boolean } = { flagOn: true },
): string {
  if (!options.flagOn || !payload) return "";
  const lines: string[] = [];
  if (payload.advice.missing_imports.length > 0) {
    lines.push(`missing_imports: ${payload.advice.missing_imports.join(", ")}`);
  }
  if (payload.advice.risk_flags.length > 0) {
    const top = payload.advice.risk_flags.slice(0, 5);
    const extra = payload.advice.risk_flags.length - top.length;
    let riskLine = `risk_flags: ${top.join(", ")}`;
    if (extra > 0) riskLine += ` (advisor_rate_limited: ${extra} more)`;
    lines.push(riskLine);
  }
  if (payload.advice.suggested_helpers.length > 0) {
    lines.push(`suggested_helpers: ${payload.advice.suggested_helpers.join(", ")}`);
  }
  if (lines.length === 0) return "[INTELLIGENCE]\n(none)";
  let body = lines.join("\n");
  if (body.length > INTELLIGENCE_CAP_CHARS) {
    body = body.substring(0, INTELLIGENCE_CAP_CHARS) + "\n[truncated: " + (body.length - INTELLIGENCE_CAP_CHARS) + " chars]";
  }
  return `[INTELLIGENCE]\n${body}`;
}

// Re-export t() for tests + downstream consumers (T-i18n-03).
export { t } from "../i18n/index.js";
