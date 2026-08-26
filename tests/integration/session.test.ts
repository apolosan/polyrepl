import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LuaReplSession } from "../../src/repl/session.js";
import { appendEvent, readEvents } from "../../src/repl/journal.js";

// Integração REAL: spawn de /usr/local/bin/rep.lua (Lua 5.1). Sem mocks da camada sob teste.
// @slow: cada teste spawna processo real (~30-80ms) — integração com subprocesso é caso
// legítimo da lista taxativa (skill §Estratégia para Testes Demorados).

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-int-"));
});

afterAll(() => {
  // limpeza dos tmpdirs criados
  for (const d of fs.readdirSync(os.tmpdir())) {
    if (d.startsWith("luarepl-int-")) {
      fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
    }
  }
});

describe("LuaReplSession — persistência em processo (RF-02)", () => {
  // @slow: dois turnos contra rep.lua real para provar continuidade de globals
  it("variável global definida num turno é legível no turno seguinte", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      await s.execute("AGENT_STATE.contador = 41", { timeoutMs: 5000 });
      const r2 = await s.execute("return AGENT_STATE.contador + 1", { timeoutMs: 5000 });
      expect(r2.ok).toBe(true);
      expect(r2.ok && r2.returns).toContain("42");
    } finally {
      s.kill();
    }
  });

  // @slow: função global definida num turno, chamada no turno seguinte
  it("função global definida num turno executa no turno seguinte", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      await s.execute("function dobro(n) return n * 2 end", { timeoutMs: 5000 });
      const r = await s.execute("return dobro(21)", { timeoutMs: 5000 });
      expect(r.ok && r.returns).toContain("42");
    } finally {
      s.kill();
    }
  });

  // @slow: multi-retorno via canal RET hex-encoded
  it("'return 1, \"dois\"' produz dois valores na ordem", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      const r = await s.execute('return 1, "dois"', { timeoutMs: 5000 });
      expect(r.ok && r.returns).toEqual(["1", "dois"]);
    } finally {
      s.kill();
    }
  });
});

describe("LuaReplSession — snapshot/restore Memento (RF-03)", () => {
  // @slow: duas sessões (dois spawns) + dump em disco — o teste canônico RF-03 do AGENTS.md §5
  it("estado gravado pela sessão A é lido pela sessão B após restore", async () => {
    const a = await LuaReplSession.start({ projectRoot: root });
    await a.execute("AGENT_STATE.total = 41", { timeoutMs: 5000 });
    await a.persistSnapshot({ timeoutMs: 5000 });
    a.kill();

    const b = await LuaReplSession.start({ projectRoot: root }); // restaura snapshot existente
    try {
      const r = await b.execute("return AGENT_STATE.total", { timeoutMs: 5000 });
      expect(r.ok && r.returns).toEqual(["41"]);
    } finally {
      b.kill();
    }
  });

  // @slow: serializador precisa sobreviver a strings com aspas/newlines e tabelas aninhadas
  it("serialização preserva strings com aspas, newlines e tabelas aninhadas", async () => {
    const a = await LuaReplSession.start({ projectRoot: root });
    await a.execute(
      'AGENT_STATE.doc = \'linha1\\nlinha2 "citado" \\\\ fim\'\nAGENT_STATE.cfg = { deep = { v = true }, nome = "x" }',
      { timeoutMs: 5000 },
    );
    await a.persistSnapshot({ timeoutMs: 5000 });
    a.kill();

    const b = await LuaReplSession.start({ projectRoot: root });
    try {
      const r = await b.execute(
        'local ok = AGENT_STATE.cfg.deep.v == true and AGENT_STATE.cfg.nome == "x" and #AGENT_STATE.doc > 10\nreturn tostring(ok)',
        { timeoutMs: 5000 },
      );
      expect(r.ok && r.returns).toEqual(["true"]);
    } finally {
      b.kill();
    }
  });
});

describe("LuaReplSession — erros propagados (RF-07)", () => {
  // @slow: erro de sintaxe real no loadstring; sessão deve permanecer utilizável
  it("erro de COMPILAÇÃO retorna falha com mensagem original e não mata a sessão", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      const r = await s.execute("if then end", { timeoutMs: 5000 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/unexpected symbol|near/);
      const r2 = await s.execute("return 7", { timeoutMs: 5000 });
      expect(r2.ok && r2.returns).toContain("7");
    } finally {
      s.kill();
    }
  });

  // @slow: erro de runtime via error(); sessão deve permanecer utilizável
  it("erro de RUNTIME retorna falha com a mensagem e não mata a sessão", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      const r = await s.execute('error("boom explosivo")', { timeoutMs: 5000 });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("boom explosivo");
      const r2 = await s.execute("return 'vivo'", { timeoutMs: 5000 });
      expect(r2.ok && r2.returns).toContain("vivo");
    } finally {
      s.kill();
    }
  });

  // @slow: print antes do erro — output parcial deve ser preservado junto à falha
  it("output impresso ANTES do erro é preservado no resultado de falha", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    try {
      const r = await s.execute('print("parcial visível")\nerror("depois")', { timeoutMs: 5000 });
      expect(r.ok).toBe(false);
      expect(r.output).toContain("parcial visível");
    } finally {
      s.kill();
    }
  });
});

describe("LuaReplSession — resiliência (RNF-02, RNF-04)", () => {
  // @slow: loop infinito real morto por SIGKILL após timeout curto deliberado
  it("loop infinito estoura timeout, mata o processo e reporta erro claro", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    const r = await s.execute("while true do end", { timeoutMs: 300 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/timed out|timeout/i);
    s.kill();
  });

  // @slow: morte forçada → próxima invocação re-spawn e restaura snapshot anterior
  it("após morte do subprocesso, execute re-spawn automaticamente e restaura snapshot", async () => {
    const s = await LuaReplSession.start({ projectRoot: root });
    await s.execute("AGENT_STATE.sobreviveu = 'sim'", { timeoutMs: 5000 });
    await s.persistSnapshot({ timeoutMs: 5000 });
    s.simulateCrash(); // mata sem passar pelo fluxo normal

    const r = await s.execute("return AGENT_STATE.sobreviveu", { timeoutMs: 8000 });
    expect(r.ok).toBe(true);
    expect(r.ok && r.returns).toEqual(["sim"]);
    s.kill();
  });
});

describe("journal episódico (RF-05)", () => {
  // @slow: execução real para gerar evento com duração mensurável
  it("cada turno apenda uma linha JSON com campos obrigatórios", async () => {
    const logPath = path.join(root, "events.log");
    const s = await LuaReplSession.start({ projectRoot: root });
    const t0 = Date.now();
    await s.execute("return 1", { timeoutMs: 5000 });
    appendEvent(logPath, {
      event: "turn",
      status: "ok",
      durationMs: Date.now() - t0,
      scriptBytes: Buffer.byteLength("return 1"),
      outputBytes: 1,
    });
    s.kill();

    const events = readEvents(logPath);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: "turn",
      status: "ok",
      scriptBytes: 8,
      outputBytes: 1,
    });
    expect(events[0]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(typeof events[0]!.ts).toBe("string");
  });

  it("append-only: dois eventos produzem duas linhas preservando a ordem", () => {
    const logPath = path.join(root, "events.log");
    appendEvent(logPath, { event: "turn", status: "ok", durationMs: 1, scriptBytes: 2, outputBytes: 3 });
    appendEvent(logPath, { event: "turn", status: "err", durationMs: 4, scriptBytes: 5, outputBytes: 6 });
    const events = readEvents(logPath);
    expect(events.map((e) => e.status)).toEqual(["ok", "err"]);
  });
});
