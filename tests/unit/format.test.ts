import { describe, expect, it } from "vitest";
import { annotateTruncation, buildToolText } from "../../src/tools/format.js";

// RF-04: print-gating — truncamento 50KB/2000 linhas com anotação de contagens
// e caminho do arquivo completo.
describe("annotateTruncation / buildToolText (RF-04)", () => {
  it("sem truncamento retorna output puro", () => {
    const text = buildToolText(
      { ok: true, output: "linha1\nlinha2", returns: [] },
      null,
    );
    expect(text).toBe("linha1\nlinha2");
  });

  it("retornos de 'return' aparecem como linhas => valor", () => {
    const text = buildToolText({ ok: true, output: "", returns: ["42", "dois"] }, null);
    expect(text).toBe("=> 42\n=> dois");
  });

  it("com truncamento anota contagens e caminho do arquivo completo", () => {
    const text = buildToolText(
      { ok: true, output: "primeiras...", returns: [] },
      {
        truncated: true,
        content: "primeiras...",
        totalLines: 5000,
        outputLines: 2000,
        totalBytes: 120_000,
        outputBytes: 49_000,
      },
      "/tmp/pi-full-123.log",
    );
    expect(text).toMatch(/\[Output truncated: 2000 of 5000 lines/);
    expect(text).toMatch(/Full output saved to: \/tmp\/pi-full-123\.log\]/);
  });

  it("erro de turno renderiza bloco [ERROR] com a mensagem original", () => {
    const text = buildToolText(
      { ok: false, error: 'turn:1: attempt to index nil', output: "" },
      null,
    );
    expect(text).toContain("[ERROR]");
    expect(text).toContain("attempt to index nil");
  });
});

describe("annotateTruncation direto", () => {
  it("retorna null quando não truncado", () => {
    expect(annotateTruncation({ truncated: false, content: "x" }, undefined)).toBeNull();
  });
});
