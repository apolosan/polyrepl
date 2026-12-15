import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-09/RNF-05: cancelamento cooperativo via AbortSignal — turno interrompido
// em <1s após abort; sinal já-abortado falha sem spawn.
describe("ReplSession — cancelamento cooperativo (RF-09, RNF-05)", () => {
    const roots = [];
    function newRoot() {
        const r = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-cancel-"));
        roots.push(r);
        return r;
    }
    afterEach(() => {
        for (const d of roots)
            fs.rmSync(d, { recursive: true, force: true });
    });
    // @slow: loop infinito real + abort deliberado (race test legítimo)
    it("abort DURANTE turno resolve <1s com erro de cancelamento", async () => {
        const s = await ReplSession.start({ projectRoot: newRoot() });
        try {
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 200);
            const t0 = Date.now();
            const result = await s.execute("while true do end", {
                timeoutMs: 30_000,
                signal: controller.signal,
            });
            const elapsed = Date.now() - t0;
            expect(result.ok).toBe(false);
            if (!result.ok)
                expect(result.error).toMatch(/cancel/i);
            expect(elapsed).toBeLessThan(1000); // RNF-05
        }
        finally {
            s.kill();
        }
    }, 15_000);
    // @slow: prova que sessão sobrevive ao cancelamento e respawna (RNF-04)
    it("após cancelamento, turno seguinte funciona normalmente", async () => {
        const root = newRoot();
        const s = await ReplSession.start({ projectRoot: root });
        await s.execute("AGENT_STATE.viveu = 'sim'", { timeoutMs: 5000 });
        await s.persistSnapshot({ timeoutMs: 5000 });
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 150);
        await s.execute("while true do end", { timeoutMs: 30_000, signal: controller.signal });
        const r = await s.execute("return AGENT_STATE.viveu", { timeoutMs: 8000 });
        expect(r.ok).toBe(true);
        expect(r.ok && r.returns).toEqual(["sim"]);
        s.kill();
    }, 20_000);
    // @slow: spawn real para provar que NÃO houve spawn (tempo ~0)
    it("signal já-abortado falha imediatamente (<50ms) sem executar código", async () => {
        const s = await ReplSession.start({ projectRoot: newRoot() });
        try {
            const controller = new AbortController();
            controller.abort();
            const t0 = Date.now();
            const r = await s.execute("return 'nunca'", {
                timeoutMs: 5000,
                signal: controller.signal,
            });
            expect(Date.now() - t0).toBeLessThan(50);
            expect(r.ok).toBe(false);
            if (!r.ok)
                expect(r.error).toMatch(/cancel/i);
        }
        finally {
            s.kill();
        }
    }, 10_000);
});
