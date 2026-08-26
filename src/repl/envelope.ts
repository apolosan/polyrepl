// RF-06: envelope auditável por turno — modelo [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]
// na ordem canônica (AGENTS.md §10, Restrição 11).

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

export function buildEnvelope(input: EnvelopeInput): string {
  const keys =
    input.stateKeys.length > 0
      ? `${input.stateKeys.join(", ")} `
      : "";
  const state = `[STATE] AGENT_STATE keys: ${keys}(${input.stateKeys.length} entries, AGENT_VERSION=${input.agentVersion})`;
  const dumpLine = input.dump.ok
    ? `[DUMP] path=${input.dump.path} bytes=${input.dump.bytes} keys=${input.dump.keyCount}`
    : `[DUMP][ERROR] ${input.dump.reason}`;
  return [
    `[ENV] lua=${input.env.lua} rep=${input.env.rep} luarepl=${input.env.luarepl}`,
    state,
    `[INPUT] ${input.input}`,
    `[OUTPUT]${input.output.length > 0 ? "\n" + input.output : ""}`,
    dumpLine,
    "[END]",
  ].join("\n");
}
