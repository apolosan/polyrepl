// Integration: pyreplTool.execute (real Jupyter kernel, hermetic via PYREPL_UV_NO_DOWNLOAD).
// Mirrors tests/integration/tool.test.ts (Lua) but with Python code.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pyreplTool, resetSessionsForTests } from "../../src/tools/pyrepl.js";

// RNF-26 hermetic CI: refuse python downloads during discovery (installed uv
// pythons satisfy the pinned requirements — see plan §3.2).
process.env.PYREPL_UV_NO_DOWNLOAD ||= "1";

let root: string;
const cleanups: Array<() => void> = [];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrepl-tool-"));
});

afterEach(() => {
  resetSessionsForTests();
  for (const c of cleanups.splice(0)) c();
});

function ctx() {
  return { cwd: root };
}

describe("pyreplTool.execute — fluxo completo (RF-79..86, RF-103..105)", () => {
  // @slow: execução real via Jupyter kernel
  it("RF-103: turn OK retorna envelope com [ENV]..[END], journal gravado e details coerentes", async () => {
    const res = await pyreplTool.execute(
      "t1",
      { code: "print('oi-py'); AGENT_STATE['counter'] = 7", timeout_ms: 30_000 },
      undefined,
      undefined,
      ctx(),
    );
    const text = res.content[0]!.text;
    for (const marker of ["[ENV]", "[STATE]", "[INPUT]", "[OUTPUT]", "[DUMP]", "[END]"]) {
      expect(text).toContain(marker);
    }
    expect(text).toContain("oi-py");
    expect(res.details.status).toBe("ok");
    expect(text).toMatch(/lang=python/);
    const logPath = path.join(root, ".agent", "events.log");
    expect(fs.existsSync(logPath)).toBe(true);
    const lines = fs.readFileSync(logPath, "utf8").trim().split("\n");
    const last = JSON.parse(lines.at(-1)!);
    expect(last).toMatchObject({ event: "turn", status: "ok" });
    // Snapshot file is the Python native repr (.py)
    expect(fs.existsSync(path.join(root, ".agent", "snapshots", "agent_state.py"))).toBe(true);
  }, 60_000);

  // @slow: erro Python real -> exceção com envelope (isError:true)
  it("RF-105: erro Python LANÇA Error contendo envelope e bloco [ERROR]", async () => {
    await expect(
      pyreplTool.execute("t2", { code: "raise ValueError('falha-proposital')", timeout_ms: 15_000 }, undefined, undefined, ctx()),
    ).rejects.toThrow(/\[ERROR\].*falha-proposital/s);
  }, 30_000);

  // @slow: output gigante (>50KB) dispara truncamento
  it("output acima de 50KB é truncado com anotação e full-log em disco", async () => {
    const res = await pyreplTool.execute(
      "t3",
      { code: "print('x' * (60 * 1024))", timeout_ms: 15_000 },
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
  }, 30_000);

  // RF-09: signal pré-abortado lança imediatamente
  it("signal pré-abortado lança erro de cancelamento sem executar", async () => {
    const controller = new AbortController();
    controller.abort();
    const t0 = Date.now();
    await expect(
      pyreplTool.execute("t4", { code: "x = 1" }, controller.signal, undefined, ctx()),
    ).rejects.toThrow(/cancel/i);
    expect(Date.now() - t0).toBeLessThan(500);
  }, 10_000);

  // RF-82 via tool: estado persiste entre invocações da MESMA tool
  it("AGENT_STATE definido numa invocação é visível na seguinte", async () => {
    await pyreplTool.execute("t5a", { code: "AGENT_STATE['tool_n'] = 7", timeout_ms: 15_000 }, undefined, undefined, ctx());
    const res = await pyreplTool.execute(
      "t5b",
      { code: "print(AGENT_STATE['tool_n'])", timeout_ms: 15_000 },
      undefined,
      undefined,
      ctx(),
    );
    expect(res.content[0]!.text).toMatch(/7/);
  }, 60_000);
});
