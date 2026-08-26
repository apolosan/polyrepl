import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";

// RF-06: envelope auditável [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END]
// na ordem canônica do modelo de saída obrigatório (AGENTS.md §10 / Restrição 11).
describe("buildEnvelope (RF-06)", () => {
  const base = {
    env: { lua: "Lua 5.1.5", rep: "/usr/local/bin/rep.lua", luarepl: "0.1.0" },
    stateKeys: ["total", "nome"],
    agentVersion: 3,
    input: "AGENT_STATE.total = 41",
    output: "ok\nfeito",
    dump: { ok: true as const, path: "/p/state.lua", bytes: 128, keyCount: 2 },
  };

  it("contém os seis marcadores na ordem canônica", () => {
    const env = buildEnvelope(base);
    const order = ["[ENV]", "[STATE]", "[INPUT]", "[OUTPUT]", "[DUMP]", "[END]"].map((m) =>
      env.indexOf(m),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("[ENV] interpola versão lua, path do rep e versão da tool", () => {
    const env = buildEnvelope(base);
    expect(env).toMatch(/^\[ENV\] lua=Lua 5\.1\.5 rep=\/usr\/local\/bin\/rep\.lua luarepl=0\.1\.0$/m);
  });

  it("[STATE] lista chaves, total e AGENT_VERSION", () => {
    const env = buildEnvelope(base);
    expect(env).toMatch(/\[STATE\] AGENT_STATE keys: total, nome \(2 entries, AGENT_VERSION=3\)/);
  });

  it("[OUTPUT] preserva múltiplas linhas do output impresso", () => {
    const env = buildEnvelope(base);
    expect(env).toContain("[OUTPUT]\nok\nfeito");
  });

  it("[DUMP] registra path, bytes e chaves serializadas", () => {
    const env = buildEnvelope(base);
    expect(env).toMatch(/\[DUMP\] path=\/p\/state\.lua bytes=128 keys=2/);
  });

  it("variante de falha de dump produz [DUMP][ERROR] com razão", () => {
    const env = buildEnvelope({
      ...base,
      dump: { ok: false as const, reason: "disk full" },
    });
    expect(env).toMatch(/\[DUMP\]\[ERROR\] disk full/);
  });

  it("estado vazio renderiza '(0 entries)' sem vírgulas soltas", () => {
    const env = buildEnvelope({ ...base, stateKeys: [] });
    expect(env).toMatch(/\[STATE\] AGENT_STATE keys: \(0 entries/);
  });
});
