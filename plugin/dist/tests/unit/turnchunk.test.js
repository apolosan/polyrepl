import { describe, expect, it } from "vitest";
import { buildTurnChunk, quoteLuaString } from "../../src/repl/turnchunk.js";
// RF-01: turn protocol — script encoded as a Lua string with escapes;
// chunk on a single physical line (interactive mode reads physical lines).
describe("quoteLuaString (RF-01)", () => {
    it("simple script gains no escapes", () => {
        expect(quoteLuaString("print('hi')")).toBe(`"print('hi')"`);
    });
    it("escapes double quotes", () => {
        expect(quoteLuaString('s = "a"')).toBe('"s = \\"a\\""');
    });
    it("escapes backslash before any other character", () => {
        expect(quoteLuaString("a\\b")).toBe('"a\\\\b"');
    });
    it("escapes newlines and CR into visible sequences (single physical line)", () => {
        const q = quoteLuaString("a\nb\r");
        expect(q).toBe('"a\\nb\\r"');
        expect(q.includes("\n")).toBe(false);
    });
});
describe("buildTurnChunk (RF-01)", () => {
    it("embeds the script verbatim, encoded, and the nonce in the OK sentinel", () => {
        const script = 'AGENT_STATE.x = 1\nreturn AGENT_STATE.x';
        const chunk = buildTurnChunk(script, "abc123");
        expect(chunk).toContain(quoteLuaString(script));
        expect(chunk).toContain("<<LUAREPL:abc123:OK>>");
    });
    it("chunk NEVER contains a physical newline (any script)", () => {
        const script = "a = 1\nb = 2\nwhile true do\n  print(x)\nend\nc = a + b";
        expect(buildTurnChunk(script, "n0").includes("\n")).toBe(false);
    });
    it("compilation error produces an ERR sentinel with hex payload", () => {
        const chunk = buildTurnChunk("if then end", "err9");
        expect(chunk).toContain('<<LUAREPL:err9:ERR:" .. LUAREPL_HEX');
    });
    it("runtime: return values pass through the hex-encoded RET channel", () => {
        expect(buildTurnChunk("return 42", "ret7")).toContain("LUAREPL_RET");
    });
});
