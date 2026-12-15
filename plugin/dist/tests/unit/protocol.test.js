import { describe, expect, it } from "vitest";
import { parseSentinelLine, stripReplNoise } from "../../src/repl/protocol.js";
// RF-01: parsing do canal sentinel — sentinel OK, sentinel ERR com payload hex,
// linhas de retorno RET hex-encoded; ruído de banner/prompt removido.
describe("parseSentinelLine (RF-01)", () => {
    it("reconhece sentinel OK com nonce", () => {
        expect(parseSentinelLine("<<LUAREPL:a1b2c3d4:OK>>")).toEqual({
            kind: "ok",
            nonce: "a1b2c3d4",
        });
    });
    it("decodifica payload hex de ERR para mensagem UTF-8 legível", () => {
        const msg = "turn:1: unexpected symbol near 'then'";
        const hex = Buffer.from(msg, "utf8").toString("hex");
        expect(parseSentinelLine(`<<LUAREPL:e5f6a7b8:ERR:${hex}>>`)).toEqual({
            kind: "err",
            nonce: "e5f6a7b8",
            error: msg,
        });
    });
    it("ignora linha que não é sentinel", () => {
        expect(parseSentinelLine("print('oi')")).toBeNull();
    });
});
describe("stripReplNoise (RF-01)", () => {
    it("remove banner do interpretador puro na abertura da sessão", () => {
        expect(stripReplNoise("Lua 5.5.1  Copyright (C) 1994-2026 Lua.org, PUC-Rio\n> 42\n", {
            firstRead: true,
        })).toBe("42\n");
    });
    it("remove prefixo de prompt '> ' do primeiro read", () => {
        expect(stripReplNoise("> olá mundo\n", { firstRead: true })).toBe("olá mundo\n");
    });
    it("não altera output impresso que contenha '>' no meio do conteúdo", () => {
        expect(stripReplNoise("x > y\n", { firstRead: false })).toBe("x > y\n");
    });
    it("preserva multi-linhas após remoção do prompt", () => {
        expect(stripReplNoise("> linha1\nlinha2\n", { firstRead: false })).toBe("linha1\nlinha2\n");
    });
});
