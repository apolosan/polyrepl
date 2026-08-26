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
  env: { lua: string; rep: string; luarepl: string };
  stateKeys: string[];
  agentVersion: number;
  input: string;
  output: string;
  dump:
    | { ok: true; path: string; bytes: number; keyCount: number }
    | { ok: false; reason: string };
}

export interface EnvelopeSection {
  /** Section marker label (e.g. "ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"). */
  label: "ENV" | "STATE" | "INPUT" | "OUTPUT" | "DUMP" | "END";
  /** Markdown body for this section (no surrounding fence). */
  body: string;
  /** Optional syntax hint for fenced code blocks (e.g. "lua", "text"). */
  lang?: string;
}

const FENCE_LUA = "\x60\x60\x60lua";
const FENCE_TEXT = "\x60\x60\x60text";
const FENCE_CLOSE = "\x60\x60\x60";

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
    `lua=${input.env.lua} rep=${input.env.rep} luarepl=${input.env.luarepl}`;
  const dumpBody = input.dump.ok
    ? `path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}`
    : `ERROR ${input.dump.reason}`;

  return [
    { label: "ENV", body: envBody, lang: "text" },
    { label: "STATE", body: stateBody, lang: "text" },
    { label: "INPUT", body: input.input, lang: "lua" },
    { label: "OUTPUT", body: input.output, lang: "text" },
    { label: "DUMP", body: dumpBody, lang: "text" },
    { label: "END", body: "", lang: undefined },
  ];
}

/** Render one section to its Markdown fragment (header + fenced body when present). */
function renderSection(section: EnvelopeSection): string {
  const header = `## [${section.label}]`;
  if (!section.body) return header;
  const fence = section.lang === "lua" ? FENCE_LUA : FENCE_TEXT;
  return `${header}\n${fence}\n${section.body}\n${FENCE_CLOSE}`;
}
