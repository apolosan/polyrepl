// RF-JSL-07 / RF-JSL-08: src/js/bridge.mjs must not corrupt valid user code while it
// prepares the AsyncFunction body.
//
// BUG-1  injectReturnBeforeLastExpr skips const/let/var/function/class/if/for/while/
//        switch/return/throw/break/continue/import/export but NOT try/catch/finally/do/
//        else/with/debugger, so a turn ending in try{...}catch{} was rewritten into
//        a return-prefixed try block and died with SyntaxError: Unexpected token try.
// BUG-1b liftMultilineStrings walks strings and comments but does NOT recognise regex
//        literals, so a regex carrying quotes mis-paired with a later string quote, the
//        span looked multi-line, and the code was rewritten into a template literal.
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
const NL = String.fromCharCode(10);
function parseResp(line) {
    const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line.trim());
    if (!m)
        return null;
    return { nonce: m[1], kind: m[2], payload: Buffer.from(m[3], "hex").toString("utf8") };
}
function encodeTurn(code, nonce) {
    return "<<JSREPL:" + nonce + ":OK:" + Buffer.from(code, "utf8").toString("hex") + ">>" + NL;
}
let proc;
const seen = [];
let seq = 0;
beforeAll(async () => {
    proc = spawn("node", [BRIDGE], { stdio: ["pipe", "pipe", "pipe"] });
    let lineBuf = "";
    proc.stdout.on("data", (chunk) => {
        lineBuf += chunk.toString("utf8");
        for (;;) {
            const nl = lineBuf.indexOf(NL);
            if (nl < 0)
                break;
            const line = lineBuf.slice(0, nl);
            lineBuf = lineBuf.slice(nl + 1);
            if (!line.trim())
                continue;
            const r = parseResp(line);
            if (r)
                seen.push(r);
        }
    });
    await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("boot timeout")), 8000);
        const c = setInterval(() => { if (seen.length > 0) {
            clearTimeout(t);
            clearInterval(c);
            res();
        } }, 40);
    });
});
afterAll(() => { try {
    proc.kill();
}
catch { /* ignore */ } });
function turn(code) {
    seq += 1;
    const nonce = ("c0de0000" + String(seq)).slice(-8);
    return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("turn timeout " + nonce)), 8000);
        const c = setInterval(() => {
            const hit = seen.find((r) => r.nonce === nonce);
            if (hit) {
                clearTimeout(t);
                clearInterval(c);
                res(hit);
            }
        }, 25);
        proc.stdin.write(encodeTurn(code, nonce));
    });
}
describe("RF-JSL-07: control-flow statements are never prefixed with return", () => {
    it("RF-JSL-07: a turn ending in try/catch executes instead of failing to parse", async () => {
        const code = ["let v = 0;", "try { v = 41; } catch (e) { v = -1; }", "v + 1"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("42");
    });
    it("RF-JSL-07: a turn whose LAST statement is try/finally still parses", async () => {
        const code = ["let done = false;", "try { done = true; } finally { done = done && true; }"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).not.toMatch(/SyntaxError/);
    });
    it("RF-JSL-07: do/while as the last statement is not rewritten", async () => {
        const code = ["let n = 0;", "do { n += 1; } while (n < 5);", "n"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("5");
    });
    it("RF-JSL-07: a trailing debugger statement is not turned into an invalid return", async () => {
        const code = ["const a = 7;", "debugger;", "a"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("7");
    });
    it("RF-JSL-07: a value expression AFTER a try block is still returned", async () => {
        const code = ["try { null; } catch (e) { null; }", "6 * 7"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("42");
    });
});
describe("RF-JSL-08: regex literals are not mistaken for string quotes", () => {
    it("RF-JSL-08: a regex carrying quotes survives the pre-parse pass", async () => {
        const q = String.fromCharCode(34);
        const bs = String.fromCharCode(92);
        const re = "const re = /[" + bs + q + "]([^" + bs + q + "]+)[" + bs + q + "]/;";
        const lit = "const s = " + q + "say " + bs + q + "hi" + bs + q + "" + q + ";";
        const code = [re, lit, "s.match(re)[1]"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("hi");
    });
    it("RF-JSL-08: a regex carrying a semicolon does not split the statement", async () => {
        const code = ["const r = /a;b/;", "(\"xa;by\").replace(r, \"-\")"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("x-y");
    });
    it("RF-JSL-08: division stays division and never opens a phantom regex", async () => {
        const code = ["const half = 84 / 2;", "half"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("42");
    });
    it("RF-JSL-08: regex flags are preserved verbatim", async () => {
        const code = ["const r = /AB/gi;", "(\"ab\").replace(r, \"z\")"].join(NL);
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("z");
    });
});
