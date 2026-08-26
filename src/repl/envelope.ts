// RF-06: envelope auditavel por turno — modelo [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]
// ordenado conforme AGENTS.md S10, restricao 11.
//
// [INPUT] e envolto em fences lua para syntax highlighting no TUI.
// [OUTPUT] fica como texto plano (nao e codigo Lua).
// O bloco [OUTPUT] e encapsulado em --[[ ... ]] (com escape de ]]]) —
// e dado de runtime, nao codigo executavel.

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

/** Escapa sequencias ]] no corpo do [OUTPUT] para --[[ ... ]] validos. */
function blockCommentEscape(s: string): string {
  return s.replace(/\]\]/g, "]]\\]");
}

const FENCE_OPEN = "```lua";
const FENCE_CLOSE = "```";

export function buildEnvelope(input: EnvelopeInput): string {
  const keys = input.stateKeys.length > 0
    ? `${input.stateKeys.join(", ")} `
    : "";
  const stateLine = `[STATE] AGENT_STATE keys: ${keys}(${input.stateKeys.length} entries, AGENT_VERSION=${input.agentVersion})`;
  const envLine = `[ENV] lua=${input.env.lua} rep=${input.env.rep} luarepl=${input.env.luarepl}`;
  const dumpLine = input.dump.ok
    ? `[DUMP] path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}`
    : `[DUMP][ERROR] ${input.dump.reason}`;

  // [INPUT]: codigo Lua envolto em fences para syntax highlighting
  const inputSection = `${FENCE_OPEN}\n-- [INPUT]\n${input.input}\n${FENCE_CLOSE}`;

  // [OUTPUT]: texto plano (nao e codigo Lua)
  const outputSection = input.output.length > 0
    ? `-- [OUTPUT]\n--[[\n${blockCommentEscape(input.output)}\n]]\]`
    : `-- [OUTPUT]`;

  return [
    `-- ${envLine}`,
    `-- ${stateLine}`,
    "",
    inputSection,
    "",
    outputSection,
    `-- ${dumpLine}`,
    "-- [END]",
  ].join("\n");
}

