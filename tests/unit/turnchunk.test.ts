import { describe, expect, it } from "vitest";
import { buildTurnChunk, quoteLuaString } from "../../src/repl/turnchunk.js";

// RF-01: protocolo de turno — script codificado como string Lua com escapes;
// chunk físico em UMA linha (modo interativo lê linhas físicas).
describe("quoteLuaString (RF-01)", () => {
  it("script simples não ganha escapes", () => {
    expect(quoteLuaString("print('hi')")).toBe(`"print('hi')"`);
  });

  it("escapa aspas duplas", () => {
    expect(quoteLuaString('s = "a"')).toBe('"s = \\"a\\""');
  });

  it("escapa barra invertida antes de qualquer outro caractere", () => {
    expect(quoteLuaString("a\\b")).toBe('"a\\\\b"');
  });

  it("escapa newlines e CR para sequências visíveis (linha física única)", () => {
    const q = quoteLuaString("a\nb\r");
    expect(q).toBe('"a\\nb\\r"');
    expect(q.includes("\n")).toBe(false);
  });
});

describe("buildTurnChunk (RF-01)", () => {
  it("embute script verbatim codificado e nonce no sentinel OK", () => {
    const script = 'AGENT_STATE.x = 1\nreturn AGENT_STATE.x';
    const chunk = buildTurnChunk(script, "abc123");
    expect(chunk).toContain(quoteLuaString(script));
    expect(chunk).toContain("<<LUAREPL:abc123:OK>>");
  });

  it("chunk NUNCA contém newline físico (qualquer script)", () => {
    const script = "a = 1\nb = 2\nwhile true do\n  print(x)\nend\nc = a + b";
    expect(buildTurnChunk(script, "n0").includes("\n")).toBe(false);
  });

  it("erro de compilação produz sentinel ERR com payload hex", () => {
    const chunk = buildTurnChunk("if then end", "err9");
    expect(chunk).toContain('<<LUAREPL:err9:ERR:" .. LUAREPL_HEX');
  });

  it("runtime: retorno de valores passa pelo canal RET hex-encoded", () => {
    expect(buildTurnChunk("return 42", "ret7")).toContain("LUAREPL_RET");
  });
});
