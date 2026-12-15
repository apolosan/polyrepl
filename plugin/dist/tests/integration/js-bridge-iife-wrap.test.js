// RF-798: bridge wrap user code in async IIFE so:
//   - top-level `return` is legal (we are inside an arrow function body)
//   - top-level `await` is legal (we are inside an async function)
//   - bare `AGENT_STATE` and `helpers` references resolve via inner-IIFE locals
//     that alias globalThis.* (so user code looks like Lua/Python REPL code).
// Regression guard: previous bridge used raw vm.runInThisContext for sync code,
// which made top-level return/await illegal and made `helpers` resolve to undefined.
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
function parseResp(line) {
    const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line.trim());
    if (!m)
        return null;
    return { nonce: m[1], kind: m[2], payload: m[3] ? Buffer.from(m[3], "hex").toString("utf8") : "" };
}
function encode(code, nonce) {
    return `<<JSREPL:${nonce}:OK:${Buffer.from(code, "utf8").toString("hex")}>>\n`;
}
let proc;
const responses = [];
beforeAll(async () => {
    proc = spawn("node", [BRIDGE], { stdio: ["pipe", "pipe", "pipe"] });
    let lineBuf = "";
    proc.stdout.on("data", (chunk) => {
        lineBuf += chunk.toString("utf8");
        for (;;) {
            const nl = lineBuf.indexOf("\n");
            if (nl < 0)
                break;
            const line = lineBuf.slice(0, nl);
            lineBuf = lineBuf.slice(nl + 1);
            if (!line.trim())
                continue;
            const r = parseResp(line);
            if (r)
                responses.push(r);
        }
    });
    await new Promise((r, j) => {
        const t = setTimeout(() => j(new Error("boot")), 5000);
        const i = setInterval(() => { if (responses.length > 0) {
            clearTimeout(t);
            clearInterval(i);
            r();
        } }, 50);
    });
});
afterAll(() => { try {
    proc.kill();
}
catch { } });
function send(code, nonce) {
    return new Promise((r, j) => {
        const t = setTimeout(() => j(new Error("turn timeout " + nonce)), 5000);
        const i = setInterval(() => {
            const f = responses.find((x) => x.nonce === nonce);
            if (f) {
                clearTimeout(t);
                clearInterval(i);
                r(f);
            }
        }, 30);
        proc.stdin.write(encode(code, nonce));
    });
}
describe("js-bridge IIFE wrap (RF-798)", () => {
    it("RF-798.1: top-level `return <value>` is captured as the result (was: SyntaxError Illegal return)", async () => {
        const r = await send("return 42;", "70000001");
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("42");
    });
    it("RF-798.2: top-level `await` returns the awaited value (regression — already covered, must still pass)", async () => {
        const r = await send("const v = await Promise.resolve(99); v + 1", "70000002");
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("100");
    });
    it("RF-798.3: bare `AGENT_STATE` is writable from user code (alias to globalThis.AGENT_STATE)", async () => {
        const write = await send("AGENT_STATE.testCounter = 7; AGENT_STATE.testCounter", "70000003");
        expect(write.kind).toBe("OK");
        expect(write.payload).toContain("7");
        const read = await send("AGENT_STATE.testCounter + 1", "70000004");
        expect(read.kind).toBe("OK");
        expect(read.payload).toContain("8");
    });
    it("RF-798.4: bare `helpers` resolves when set on globalThis (via preamble/injection)", async () => {
        // Pre-load helpers via a setup turn (simulates what the JS backend preamble does
        // when the helpers library is shipped to the bridge).
        const setup = await send("(function(){ globalThis.helpers = { ping: () => 'pong-from-helpers' }; })();", "70000005");
        expect(setup.kind).toBe("OK");
        const r = await send("helpers.ping()", "70000006");
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("pong-from-helpers");
    });
    it("RF-798.5: console.log + last-expression-value still both reach [OUTPUT] (regression for RF-776)", async () => {
        const r = await send("console.log('hi-from-wrap'); 7 * 6", "70000007");
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("hi-from-wrap");
        expect(r.payload).toContain("42");
    });
    it("RF-798.6: bridge survives a syntax error after the IIFE wrap (regression for RF-775)", async () => {
        const r1 = await send("const x = ;", "70000008");
        expect(r1.kind).toBe("ERR");
        const r2 = await send("1 + 1", "70000009");
        expect(r2.kind).toBe("OK");
        expect(r2.payload).toContain("2");
    });
    it("RF-798.7: top-level multi-statement with early `return` and side effects (was: illegal)", async () => {
        const code = [
            "globalThis.__sideEffect = 0;",
            "function bump() { globalThis.__sideEffect += 1; return globalThis.__sideEffect; }",
            "bump();",
            "bump();",
            "return bump() * 10;", // 3 * 10 = 30
        ].join("\n");
        const r = await send(code, "7000000a");
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("30");
    });
});
