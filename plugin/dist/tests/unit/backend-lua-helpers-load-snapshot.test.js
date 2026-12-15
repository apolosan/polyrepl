// tests/unit/backend-lua-helpers-load-snapshot.test.ts
//
// RF-FIX-LIB-07: LuaBackend.helpersLoadChunk() wraps the helpers source in
// LUAREPL_LOADFN(...)() so it can be sent as a single physical line. Acts as
// a regression sentinel — any modification to the wrap/unwrap logic must be
// matched by a corresponding test update (or be flagged as a regression).
import { describe, expect, it } from "vitest";
import { LuaBackend } from "../../src/repl/backend-lua.js";
describe("LuaBackend.helpersLoadChunk (RF-FIX-LIB-07)", () => {
    it("RF-FIX-LIB-07.1: chunk is wrapped with matching level-N long-bracket delimiters", () => {
        const backend = new LuaBackend();
        const source = "return 1 -- helpers body\n";
        const chunk = backend.helpersLoadChunk(source);
        // open/close must use the SAME level (no off-by-one in the bracket count)
        const open = /\[=*\[/;
        const close = /\]=*\]/;
        const openMatch = open.exec(chunk);
        const closeMatch = close.exec(chunk);
        expect(openMatch).not.toBeNull();
        expect(closeMatch).not.toBeNull();
        expect(openMatch[0].length).toBe(closeMatch[0].length);
        // and the helpers source sits between them
        expect(chunk).toContain("return 1");
    });
    it("RF-FIX-LIB-07.2: the wrap uses LUAREPL_LOADFN for Lua 5.1/5.4 compatibility", () => {
        const backend = new LuaBackend();
        const chunk = backend.helpersLoadChunk("print('hi')");
        expect(chunk).toContain("LUAREPL_LOADFN");
        expect(chunk).toMatch(/\)\(\)$/); // immediately-invoked function
    });
});
