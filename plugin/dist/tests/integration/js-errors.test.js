// RF-775: syntax + runtime errors → classified ERR; bridge survives.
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
    await new Promise((r, j) => { const t = setTimeout(() => j(new Error("boot")), 5000); const i = setInterval(() => { if (responses.length > 0) {
        clearTimeout(t);
        clearInterval(i);
        r();
    } }, 50); });
});
afterAll(() => { try {
    proc.kill();
}
catch { } });
function send(code, nonce) {
    return new Promise((r, j) => { const t = setTimeout(() => j(new Error("timeout")), 5000); const i = setInterval(() => { const f = responses.find((x) => x.nonce === nonce); if (f) {
        clearTimeout(t);
        clearInterval(i);
        r(f);
    } }, 30); proc.stdin.write(encode(code, nonce)); });
}
describe("js-errors integration (RF-775)", () => {
    it("RF-775: syntax error → ERR (process survives — next turn still OK)", async () => {
        const r1 = await send("const x = ;", "20000001");
        expect(r1.kind).toBe("ERR");
        expect(r1.payload).toMatch(/Syntax|token|Unexpected/i);
        const r2 = await send("1 + 1", "20000002");
        expect(r2.kind).toBe("OK");
        expect(r2.payload).toContain("2");
    });
    it("RF-775: runtime error → ERR (with stack trace); process survives", async () => {
        const r1 = await send("throw new Error('boom-from-turn')", "20000003");
        expect(r1.kind).toBe("ERR");
        expect(r1.payload).toMatch(/boom-from-turn/);
        const r2 = await send("'still alive'", "20000004");
        expect(r2.kind).toBe("OK");
        expect(r2.payload).toContain("still alive");
    });
    it("RF-775: undefined reference (ReferenceError) → ERR", async () => {
        const r = await send("nonExistentVar", "20000005");
        expect(r.kind).toBe("ERR");
    });
});
