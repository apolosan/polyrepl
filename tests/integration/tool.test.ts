import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { luareplTool, resetSessionsForTests } from "../../src/tools/luarepl.js";

// Integração da CAMADA TOOL (execute completo): envelope, journal, truncamento,
// propagação de erro e cancelamento — contra interpretador real (sem mock).
// Objetivo de cobertura: src/tools/** >= 90% (RNF-06).

let root: string;
const cleanups: Array<() => void> = [];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-tool-"));
});

afterEach(() => {
  resetSessionsForTests();
  for (const c of cleanups.splice(0)) c();
});

function ctx() {
  return { cwd: root };
}

describe("luareplTool.execute — fluxo completo (RF-01..06)", () => {
  // @slow: execução real via subprocesso
  it("turno OK retorna envelope com [ENV]..[END], journal gravado e details coerentes", async () => {
    const res = await luareplTool.execute(
      "t1",
      { code: "print('oi-tool'); return 40 + 2" },
      undefined,
      undefined,
      ctx(),
    );
    const text = res.content[0]!.text;
    for (const marker of ["[ENV]", "[STATE]", "[INPUT]", "[OUTPUT]", "[END]"]) {
      expect(text).toContain(marker);
    }
    expect(text).toContain("oi-tool");
    expect(text).toContain("=> 42");
    expect(res.details.status).toBe("ok");

    const logPath = path.join(root, ".agent", "events.log");
    expect(fs.existsSync(logPath)).toBe(true);
    // RF-NARR-REG (§5.5): the learner ships ON, so the journal tail now also carries
    // the learner events (pair_skipped / reflection_disabled / telemetry). The
    // intent of this assertion is "the turn was journaled", not "the turn event is
    // the last line" — the position was an artifact of the learner being OFF.
    const events = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { event?: string; status?: string });
    expect(events).toContainEqual(expect.objectContaining({ event: "turn", status: "ok" }));

    expect(fs.existsSync(path.join(root, ".agent", "snapshots", "agent_state.lua"))).toBe(true);
  }, 15_000);

  // @slow: erro Lua real => exceção com envelope (isError:true)
  it("erro Lua LANÇA Error contendo envelope e bloco [ERROR]", async () => {
    await expect(
      luareplTool.execute("t2", { code: 'error("falha-proposital")' }, undefined, undefined, ctx()),
    ).rejects.toThrow(/\[ERROR\].*falha-proposital/s);
  }, 15_000);

  // @slow: output gigante (>50KB) dispara truncamento + arquivo completo
  it("output acima de 50KB é truncado com anotação e full-log em disco", async () => {
    const res = await luareplTool.execute(
      "t3",
      { code: "print(('x'):rep(60 * 1024))" },
      undefined,
      undefined,
      ctx(),
    );
    const text = res.content[0]!.text;
    expect(text.length).toBeLessThan(60 * 1024);
    expect(text).toMatch(/truncated/i);
    const full = fs.readFileSync(path.join(root, ".agent", "last-full-output.log"), "utf8");
    expect(full.length).toBeGreaterThan(55 * 1024);
    expect(res.details.truncated).toBe(true);
  }, 20_000);

  // RF-09: signal já-abortado lança imediatamente
  it("signal pré-abortado lança erro de cancelamento sem executar", async () => {
    const controller = new AbortController();
    controller.abort();
    const t0 = Date.now();
    await expect(
      luareplTool.execute("t4", { code: "return 1" }, controller.signal, undefined, ctx()),
    ).rejects.toThrow(/cancel/i);
    expect(Date.now() - t0).toBeLessThan(200);
  }, 10_000);

  // RF-02 via tool: estado persiste entre invocações da MESMA tool
  it("AGENT_STATE definido numa invocação é visível na seguinte", async () => {
    await luareplTool.execute("t5a", { code: "AGENT_STATE.tool_n = 7" }, undefined, undefined, ctx());
    const res = await luareplTool.execute(
      "t5b",
      { code: "return AGENT_STATE.tool_n" },
      undefined,
      undefined,
      ctx(),
    );
    expect(res.content[0]!.text).toContain("=> 7");
  }, 20_000);
});
