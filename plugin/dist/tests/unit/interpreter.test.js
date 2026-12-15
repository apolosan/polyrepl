import { describe, expect, it } from "vitest";
import { discoverInterpreter, INTERPRETER_PRIORITY } from "../../src/repl/interpreter.js";
// RF-08 (rev: DECISÃO DO USUÁRIO — sem rep.lua): resolver o binário do
// interpretador Lua mais recente estável disponível; a sessão o executa em modo REPL puro.
describe("discoverInterpreter (RF-08)", () => {
    it("cadeia de precedência é ordenada do mais novo ao mais velho", () => {
        expect(INTERPRETER_PRIORITY).toEqual([
            "lua5.5",
            "lua5.4",
            "lua5.3",
            "lua5.2",
            "lua5.1",
            "lua",
        ]);
    });
    it("escolhe o primeiro candidato existente na ordem de precedência", async () => {
        const d = await discoverInterpreter({
            probe: async () => ({ "lua5.5": false, "lua5.4": false, "lua5.3": true, "lua5.2": true, "lua5.1": true, lua: true }),
        });
        expect(d.bin).toBe("lua5.3");
    });
    it("fallback final é 'lua' quando nenhuma versão pontual existe", async () => {
        const d = await discoverInterpreter({
            probe: async () => ({ "lua5.5": false, "lua5.4": false, "lua5.3": false, "lua5.2": false, "lua5.1": false, lua: true }),
        });
        expect(d.bin).toBe("lua");
    });
    it("override LUAREPL_LUA vence qualquer descoberta", async () => {
        const d = await discoverInterpreter({ envLua: "/opt/custom/lua55" });
        expect(d.bin).toBe("/opt/custom/lua55");
    });
    it("sem nenhum candidato disponível lança erro com a lista procurada", async () => {
        await expect(discoverInterpreter({
            probe: async () => ({ "lua5.5": false, "lua5.4": false, "lua5.3": false, "lua5.2": false, "lua5.1": false, lua: false }),
        })).rejects.toThrow(/nenhum interpretador Lua/);
    });
});
