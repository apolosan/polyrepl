// RF-13 (M1): llm_query disponível como global no REPL via ponte coroutine.
// Integração REAL: spawn de lua -i; backend é handler TS injetado (RNF-14).
// @slow: subprocesso real por teste — caso legítimo (skill §Testes Demorados).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../../src/repl/session.js";
describe("session.execWithHostCalls (RF-13)", () => {
    let session;
    beforeEach(async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-rlm-"));
        session = await ReplSession.start({ projectRoot: root });
    });
    afterEach(() => session?.kill());
    it("RF-13: llm_query global resolve via handler e resultado entra no output", async () => {
        const res = await session.execWithHostCalls(`print("resp=" .. llm_query("qual capital?"))`, async () => "Paris");
        expect(res.ok).toBe(true);
        expect(res.output).toContain("resp=Paris");
    });
    it("RF-13: múltiplas sub-chamadas no MESMO turno (loop de resume)", async () => {
        const prompts = [];
        const res = await session.execWithHostCalls(`print(llm_query("a") .. "|" .. llm_query("b"))`, async (req) => {
            prompts.push(req.prompt);
            return req.prompt === "a" ? "A2" : "B2";
        });
        expect(res.ok).toBe(true);
        expect(prompts).toEqual(["a", "b"]);
        expect(res.output).toContain("A2|B2");
    });
    it("RF-13: handler que lança erro propaga como falha tipada; sessão vive", async () => {
        const res = await session.execWithHostCalls(`print(llm_query("x"))`, async () => {
            throw new Error("ECONNREFUSED");
        });
        expect(res.ok).toBe(false);
        if (!res.ok)
            expect(res.error).toMatch(/ECONNREFUSED/);
        const nxt = await session.execute(`print("vivo")`, { timeoutMs: 5000 });
        expect(nxt.ok).toBe(true);
    });
    it("RF-13: script SEM sub-chamada comporta-se como execute normal", async () => {
        const res = await session.execWithHostCalls(`print("direto")`, async () => "nunca");
        expect(res.ok).toBe(true);
        expect(res.output).toContain("direto");
    });
});
