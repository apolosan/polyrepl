// RF-06: per-turn audit envelope — model [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END].
// Order follows AGENTS.md §10, restriction 11.
//
// [INPUT] is wrapped in a lua fence so the Markdown component (renderResult)
// calls the Lua syntax highlighter; [OUTPUT] is rendered as a fenced plain-text
// block (`text`) — it is runtime output, not executable code, so we keep it
// outside the Lua language hint.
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
  dump:
    | { ok: true; path: string; bytes: number; keyCount: number }
    | { ok: false; reason: string };
}
export interface EnvelopeSection {
  /** Section marker label (e.g. "ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"). */
  label: "ENV" | "HELPERS" | "STATE" | "INPUT" | "OUTPUT" | "REFLECTION" | "CONTEXT" | "DUMP" | "END";
  /** Markdown body for this section (no surrounding fence). */
  body: string;
  /** Optional syntax hint for fenced code blocks (e.g. "lua", "text"). */
  lang?: string;
}
const FENCE_LUA = "\x60\x60\x60lua";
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
  const keys =
    input.stateKeys.length > 0 ? `${input.stateKeys.join(", ")} ` : "";
  const stateBody =
    `AGENT_STATE keys: ${keys}(${input.stateKeys.length} entries, AGENT_VERSION=${input.agentVersion})`;
  const envBody =
    "lua" in input.env
      ? `lua=${input.env.lua} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`
      : `lang=${input.env.lang} py=${input.env.py} ipykernel=${input.env.ipykernel} jc=${input.env.jc} zmq=${input.env.zmq} rep=${input.env.rep} polyrepl=${input.env.polyrepl}`;
  const dumpBody = input.dump.ok
    ? `path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}`
    : `ERROR ${input.dump.reason}`;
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
  sections.push(
    { label: "STATE", body: stateBody, lang: "text" },
    { label: "INPUT", body: input.input, lang: "lua" },
    { label: "OUTPUT", body: input.output, lang: "text" },
    ...(input.reflection !== undefined ? [{ label: "REFLECTION" as const, body: `${input.reflection}\n\n${REFLECTION_NOTICE}`, lang: "text" as const }] : []),
    ...(input.context !== undefined ? [{ label: "CONTEXT" as const, body: input.context, lang: "text" as const }] : []),
        { label: "DUMP", body: dumpBody, lang: "text" },
    { label: "END", body: "", lang: undefined },
  );
  return sections;
}
/** Render one section to its Markdown fragment (header + fenced body when present). */
function renderSection(section: EnvelopeSection): string {
  const header = `## [${section.label}]`;
  if (!section.body) return header;
  const fence = section.lang === "lua" ? FENCE_LUA : FENCE_TEXT;
  return `${header}\n${fence}\n${section.body}\n${FENCE_CLOSE}`;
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
  const dumpBody = sectionBody(sections, "DUMP")[0] ?? "";
  const dumpSummary = dumpBody.startsWith("path=") ? "ok" : dumpBody || "unknown";
  const header = language === "python" ? "## [PYREPL]" : "## [LUAREPL]";
  return [
    header,
    envLine,
    `STATE: ${stateSummary} · INPUT: ${inputLines} ln · OUTPUT: ${outputLines} ln · REFLECTION: ${reflectionLines} ln · CONTEXT: ${contextLines} ln · DUMP: ${dumpSummary}`,
    "_ctrl+o to expand — full envelope preserved in model context_",
  ].join("\n");
}
