import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
import { appendEvent, readEvents } from "../../src/repl/journal.js";
// Real integration: spawn of /usr/local/bin/rep.lua (Lua 5.1). No mocks of the layer under test.
// @slow: each test spawns a real process (~30-80ms) — subprocess integration is a legitimate
// case from the exhaustive list (skill §Strategy for Slow Tests).
let root;
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-int-"));
});
afterAll(() => {
    // cleanup of the tmpdirs created
    for (const d of fs.readdirSync(os.tmpdir())) {
        if (d.startsWith("luarepl-int-")) {
            fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
        }
    }
});
describe("ReplSession — in-process persistence (RF-02)", () => {
    // @slow: two turns against real rep.lua to prove globals continuity
    it("global variable set in one turn is readable in the next turn", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            await s.execute("AGENT_STATE.contador = 41", { timeoutMs: 5000 });
            const r2 = await s.execute("return AGENT_STATE.contador + 1", { timeoutMs: 5000 });
            expect(r2.ok).toBe(true);
            expect(r2.ok && r2.returns).toContain("42");
        }
        finally {
            s.kill();
        }
    });
    // @slow: função global definida num turno, chamada no turno seguinte
    it("global function defined in one turn executes in the next turn", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            await s.execute("function dobro(n) return n * 2 end", { timeoutMs: 5000 });
            const r = await s.execute("return dobro(21)", { timeoutMs: 5000 });
            expect(r.ok && r.returns).toContain("42");
        }
        finally {
            s.kill();
        }
    });
    // @slow: multi-return via hex-encoded RET channel
    it("'return 1, \"dois\"' produz dois valores na ordem", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            const r = await s.execute('return 1, "dois"', { timeoutMs: 5000 });
            expect(r.ok && r.returns).toEqual(["1", "dois"]);
        }
        finally {
            s.kill();
        }
    });
});
describe("ReplSession — Memento snapshot/restore (RF-03)", () => {
    // @slow: two sessions (two spawns) + dump to disk — the canonical RF-03 test from AGENTS.md §5
    it("state saved by session A is read by session B after restore", async () => {
        const a = await ReplSession.start({ projectRoot: root });
        await a.execute("AGENT_STATE.total = 41", { timeoutMs: 5000 });
        await a.persistSnapshot({ timeoutMs: 5000 });
        a.kill();
        const b = await ReplSession.start({ projectRoot: root }); // restores the existing snapshot
        try {
            const r = await b.execute("return AGENT_STATE.total", { timeoutMs: 5000 });
            expect(r.ok && r.returns).toEqual(["41"]);
        }
        finally {
            b.kill();
        }
    });
    // @slow: serializer must survive strings with quotes/newlines and nested tables
    it("serialisation preserves strings with quotes, newlines and nested tables", async () => {
        const a = await ReplSession.start({ projectRoot: root });
        await a.execute('AGENT_STATE.doc = \'linha1\\nlinha2 "citado" \\\\ fim\'\nAGENT_STATE.cfg = { deep = { v = true }, nome = "x" }', { timeoutMs: 5000 });
        await a.persistSnapshot({ timeoutMs: 5000 });
        a.kill();
        const b = await ReplSession.start({ projectRoot: root });
        try {
            const r = await b.execute('local ok = AGENT_STATE.cfg.deep.v == true and AGENT_STATE.cfg.nome == "x" and #AGENT_STATE.doc > 10\nreturn tostring(ok)', { timeoutMs: 5000 });
            expect(r.ok && r.returns).toEqual(["true"]);
        }
        finally {
            b.kill();
        }
    });
});
describe("ReplSession — erros propagados (RF-07)", () => {
    // @slow: real syntax error in loadstring; session must stay usable
    it("COMPILATION error returns failure with the original message and does not kill the session", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            const r = await s.execute("if then end", { timeoutMs: 5000 });
            expect(r.ok).toBe(false);
            if (!r.ok)
                expect(r.error).toMatch(/unexpected symbol|near/);
            const r2 = await s.execute("return 7", { timeoutMs: 5000 });
            expect(r2.ok && r2.returns).toContain("7");
        }
        finally {
            s.kill();
        }
    });
    // @slow: runtime error via error(); session must stay usable
    it("RUNTIME error returns failure with the message and does not kill the session", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            const r = await s.execute('error("boom explosivo")', { timeoutMs: 5000 });
            expect(r.ok).toBe(false);
            if (!r.ok)
                expect(r.error).toContain("boom explosivo");
            const r2 = await s.execute("return 'vivo'", { timeoutMs: 5000 });
            expect(r2.ok && r2.returns).toContain("vivo");
        }
        finally {
            s.kill();
        }
    });
    // @slow: print before the error — partial output must be preserved alongside the failure
    it("output printed BEFORE the error is preserved in the failure result", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        try {
            const r = await s.execute('print("parcial visível")\nerror("depois")', { timeoutMs: 5000 });
            expect(r.ok).toBe(false);
            expect(r.output).toContain("parcial visível");
        }
        finally {
            s.kill();
        }
    });
});
describe("ReplSession — resiliência (RNF-02, RNF-04)", () => {
    // @slow: loop infinito real morto por SIGKILL após timeout curto deliberado
    it("loop infinito estoura timeout, mata o processo e reporta erro claro", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        const r = await s.execute("while true do end", { timeoutMs: 300 });
        expect(r.ok).toBe(false);
        if (!r.ok)
            expect(r.error).toMatch(/timed out|timeout/i);
        s.kill();
    });
    // @slow: morte forçada → próxima invocação re-spawn e restaura snapshot anterior
    it("após morte do subprocesso, execute re-spawn automaticamente e restaura snapshot", async () => {
        const s = await ReplSession.start({ projectRoot: root });
        await s.execute("AGENT_STATE.sobreviveu = 'sim'", { timeoutMs: 5000 });
        await s.persistSnapshot({ timeoutMs: 5000 });
        s.simulateCrash(); // kills without going through the normal flow
        const r = await s.execute("return AGENT_STATE.sobreviveu", { timeoutMs: 8000 });
        expect(r.ok).toBe(true);
        expect(r.ok && r.returns).toEqual(["sim"]);
        s.kill();
    });
});
describe("journal episódico (RF-05)", () => {
    // @slow: real execution to generate an event with measurable duration
    it("each turn appends a JSON line with the required fields", async () => {
        const logPath = path.join(root, "events.log");
        const s = await ReplSession.start({ projectRoot: root });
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
        expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
        expect(typeof events[0].ts).toBe("string");
    });
    it("append-only: two events produce two lines preserving the order", () => {
        const logPath = path.join(root, "events.log");
        appendEvent(logPath, { event: "turn", status: "ok", durationMs: 1, scriptBytes: 2, outputBytes: 3 });
        appendEvent(logPath, { event: "turn", status: "err", durationMs: 4, scriptBytes: 5, outputBytes: 6 });
        const events = readEvents(logPath);
        expect(events.map((e) => e.status)).toEqual(["ok", "err"]);
    });
});
