// RF-06: envelope auditável [ENV]/[STATE]/[INPUT]/[OUTPUT]/[DUMP]/[END].
// Marcadores viram comentários Lua (`-- [...]`); fences ````lua` envolvem
// apenas o bloco [INPUT] (highlighting); [OUTPUT] vai em block comment --[[ ]].
import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";

const baseEnv = { lua: "Lua 5.5", rep: "lua5.5 -i", luarepl: "0.1.0" };
const baseDump = { ok: true as const, path: "/tmp/snap.lua", bytes: 1668, keyCount: 7 };

describe("buildEnvelope (RF-06)", () => {
  it("[INPUT] é envelopado em fences ```lua; envelope inicia em -- [ENV] e termina em -- [END]", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: ["a"],
      agentVersion: 1,
      input: "print('x')",
      output: "x\n",
      dump: baseDump,
    });
    // contrato M2..M12: fences envolvem APENAS o bloco [INPUT];
    // envelope inicia com -- [ENV] e termina com -- [END].
    expect(env.split("\n")[0]).toBe("-- [ENV] lua=Lua 5.5 rep=lua5.5 -i luarepl=0.1.0");
    expect(env).toContain("```lua\n-- [INPUT]\nprint('x')\n```");
    expect(env.trimEnd().split("\n").at(-1)).toBe("-- [END]");
  });

  it("ordem canônica: ENV → STATE → INPUT → OUTPUT → DUMP → END", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "print('x')", output: "x\n", dump: baseDump,
    });
    const order = ["ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"].map((m) =>
      env.indexOf(`-- [${m}]`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    for (let i = 1; i < order.length; i++) expect(order[i]! > order[i - 1]!).toBe(true);
  });

  it("todos os marcadores são comentários Lua (prefixo `-- `)", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "x=1", output: "", dump: baseDump,
    });
    for (const m of ["[ENV]", "[STATE]", "[INPUT]", "[OUTPUT]", "[DUMP]", "[END]"]) {
      // marcador deve aparecer apenas na forma `-- [m]`, nunca como código
      const bare = env.split(`-- ${m}`).length - 1;
      const total = env.split(m).length - 1;
      expect(bare).toBeGreaterThan(0);
      expect(bare).toBe(total);
    }
  });

  it("[INPUT] corpo permanece executável (sem prefixo de comentário)", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "local s = 'oi'\nprint(s)",
      output: "",
      dump: baseDump,
    });
    // código dentro do bloco [INPUT] não pode ter `-- ` no início de cada linha
    const inputBlock = env.split("-- [INPUT]\n")[1]!.split("\n-- [OUTPUT]")[0]!;
    expect(inputBlock).toContain("local s = 'oi'");
    expect(inputBlock).toContain("print(s)");
    // primeira linha do corpo não é comentário
    expect(inputBlock.split("\n")[0]).not.toMatch(/^\s*--/);
  });



  it("[OUTPUT] escapa sequências `]]` no corpo", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "x", output: "linha ]] perigosa\noutra ]]\n",
      dump: baseDump,
    });
    expect(env).toContain("linha ]]\\] perigosa");
    expect(env).toContain("outra ]]\\]");
  });

  it("[OUTPUT] vazio produz apenas o marcador `-- [OUTPUT]`, sem block", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: [], agentVersion: 1,
      input: "x", output: "", dump: baseDump,
    });
    expect(env).toMatch(/-- \[OUTPUT\]\n-- \[DUMP\]/);
    expect(env).not.toContain("--[[");
  });

  it("[ENV] interpola versão lua, path do rep e versão da tool", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "x", output: "", dump: baseDump,
    });
    expect(env).toContain("-- [ENV] lua=Lua 5.5 rep=lua5.5 -i luarepl=0.1.0");
  });

  it("[STATE] lista chaves, total e AGENT_VERSION", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a", "b", "c"], agentVersion: 7,
      input: "x", output: "", dump: baseDump,
    });
    expect(env).toContain("-- [STATE] AGENT_STATE keys: a, b, c (3 entries, AGENT_VERSION=7)");
  });

  it("[DUMP] registra path, bytes e chaves serializadas", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "x", output: "", dump: baseDump,
    });
    expect(env).toContain("-- [DUMP] path=/tmp/snap.lua bytes=1668 keys=7");
  });

  it("variante de falha de dump produz [DUMP][ERROR] com razão", () => {
    const env = buildEnvelope({
      env: baseEnv, stateKeys: ["a"], agentVersion: 1,
      input: "x", output: "",
      dump: { ok: false, reason: "io.open nil" },
    });
    expect(env).toContain("-- [DUMP][ERROR] io.open nil");
  });

  it("RF-06: stateKeys NUNCA é truncado (envolve TODAS as chaves do AGENT_STATE)", () => {
    const env = buildEnvelope({
      env: baseEnv,
      stateKeys: Array.from({ length: 50 }, (_, i) => "k" + i),
      agentVersion: 1,
      input: "x", output: "",
      dump: baseDump,
    });
    expect(env).toMatch(/\(50 entries/);
    expect(env).toContain("k0,");
    expect(env).toContain("k49");
  });
});
