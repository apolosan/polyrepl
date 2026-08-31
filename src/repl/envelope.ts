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
export interface EnvelopeInput {
  env: { lua: string; rep: string; polyrepl: string } | { lang: "python"; py: string; ipykernel: string; jc: string; zmq: string; rep: string; polyrepl: string };
  stateKeys: string[];
  agentVersion: number;
  input: string;
  output: string;
  /** RF-66: optional one-shot helper catalog text rendered between [ENV] and [STATE]. */
  helpers?: string;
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
  dump?: 
    | { ok: true; path: string; bytes: number; keyCount: number }
    | { ok: false; reason: string };
}
export interface EnvelopeSection {
  /** Section marker label (e.g. "ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"). */
  label: "ENV" | "HELPERS" | "SUBTASKS" | "STATE" | "INPUT" | "OUTPUT" | "REFLECTION" | "CONTEXT" | "DUMP" | "END";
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
const FENCE_TEXT = "\x60\x60\x60text";
const FENCE_CLOSE = "\x60\x60\x60";

/**
 * RF-77: hardcoded reflective-guidance notice terminating the [REFLECTION]
 * section. Appended by the builder AFTER the analysis body (sub-LLM generated
 * or degradation notice alike) — never LLM-generated, never user-supplied.
 */
export const REFLECTION_NOTICE =
  "[notice] The previous questions are reflective guidance and clarifications. Answer or ignore them at your discretion, SPECIALLY when necessary to avoid regression or a real harm (e.g. a critical restriction violation, data loss, or a destructive action), and also when you are not so certain about what you are doing. Continue your task unless one of the questions surfaces a hard blocker.";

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
  const envBody =
    "lua" in input.env
      ? `lua=${input.env.lua} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : `lang=${input.env.lang} py=${input.env.py} ipykernel=${input.env.ipykernel} jc=${input.env.jc} zmq=${input.env.zmq} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`;
  const dumpBody = input.dump
    ? input.dump.ok
      ? `path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}`
      : `ERROR ${input.dump.reason}`
    : "";
  const sections: EnvelopeSection[] = [
    { label: "ENV", body: envBody, lang: "text" },
  ];
  if (input.helpers !== undefined) {
    sections.push({
      label: "HELPERS",
      body: input.helpers || "(helpers catalog unavailable)",
      lang: "text",
    });
  }
  // RF-164: [SUBTASKS] between [HELPERS] and [STATE], only when there is at least one task.
  if (input.subtasks && input.subtasks.tasks.length > 0) {
    sections.push({
      label: "SUBTASKS",
      body: buildSubtasksBody(input.subtasks),
      lang: "text",
    });
  }
  sections.push(
    { label: "STATE", body: stateBody, lang: "text" },
    // RF-202: the fence language MUST follow the active backend — a hardcoded
    // "lua" here made every Python turn render as Lua (the recurring "invokes
    // the Lua REPL" complaint was this lie; routing was already correct).
    { label: "INPUT", body: input.input, lang: "lua" in input.env ? "lua" : "python" },
    { label: "OUTPUT", body: input.output, lang: "text" },
    ...(input.reflection !== undefined ? [{ label: "REFLECTION" as const, body: `${input.reflection}\n\n${REFLECTION_NOTICE}`, lang: "text" as const }] : []),
    ...(input.context !== undefined ? [{ label: "CONTEXT" as const, body: input.context, lang: "text" as const }] : []),
    ...(input.dump ? [{ label: "DUMP" as const, body: dumpBody, lang: "text" as const }] : []),
    { label: "END", body: "", lang: undefined },
  );
  return sections;
}
/** Render one section to its Markdown fragment (header + fenced body when present). */
function renderSection(section: EnvelopeSection): string {
  const header = `## [${section.label}]`;
  if (!section.body) return header;
  const fence =
    section.lang === "lua" ? FENCE_LUA : section.lang === "python" ? FENCE_PYTHON : FENCE_TEXT;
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
 */
const SECTION_MARKER = /^##\s*(\[[A-Z]+\])/;
const FENCE = "```";
interface ParsedSection {
  label: string;
  body: string[];
}
function parseEnvelopeSections(envelope: string): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let cur: ParsedSection | undefined;
  for (const line of envelope.split("\n")) {
    const m = line.match(SECTION_MARKER);
    if (m) {
      cur = { label: m[1]!, body: [] };
      sections.push(cur);
    } else if (cur) {
      cur.body.push(line);
    }
  }
  return sections;
}
/** Body lines of a section, excluding fence lines and blank padding. */

function sectionBody(sections: ParsedSection[], label: string): string[] {
  const sec = sections.find((s) => s.label === `[${label}]`);
  if (!sec) return [];
  return sec.body.filter((l) => l.trim().length > 0 && !l.startsWith(FENCE));
}
export function buildCollapsedPreview(
  envelope: string,
  /** RF-93: active REPL tool's language. Default "lua" for backward compatibility. */
  language: "lua" | "python" = "lua",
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
  const header = language === "python" ? "## [PYREPL]" : "## [LUAREPL]";
  // RF-164: SUBTASKS count surfaced in the collapsed preview when the section is present.
  const subtaskSection = sections.find((s) => s.label === "[SUBTASKS]");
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
