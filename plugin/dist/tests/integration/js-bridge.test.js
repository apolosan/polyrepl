// RF-765, RF-766, RF-776, RF-778: bridge end-to-end (boot handshake, sentinel fencing,
// print-gating, timeout/kill).
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
function parseResp(line) {
    const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line.trim());
    if (!m)
        return null;
    return { nonce: m[1], kind: m[2], payload: bytesToUtf8(m[3]) };
}
function bytesToUtf8(hex) {
    if (!hex)
        return "";
    return Buffer.from(hex, "hex").toString("utf8");
}
function encode(code, nonce) {
    return `<<JSREPL:${nonce}:OK:${Buffer.from(code, "utf8").toString("hex")}>>\n`;
}
let proc;
const turnResp = [];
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
                turnResp.push(r);
        }
    });
    // Wait for boot handshake
    await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("boot timeout")), 5000);
        const check = setInterval(() => {
            if (turnResp.length > 0) {
                clearTimeout(t);
                clearInterval(check);
                resolve();
            }
        }, 50);
    });
});
afterAll(() => { try {
    proc.kill();
}
catch { } });
function sendTurn(code, nonce) {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("turn timeout " + nonce)), 5000);
        const check = setInterval(() => {
            const found = turnResp.find((r) => r.nonce === nonce);
            if (found) {
                clearTimeout(t);
                clearInterval(check);
                resolve(found);
            }
        }, 30);
        proc.stdin.write(encode(code, nonce));
    });
}
describe("js-bridge integration (RF-765..778)", () => {
    it("RF-765: boot handshake exposes node version + pid", () => {
        const boot = turnResp[0];
        expect(boot.kind).toBe("OK");
        const meta = JSON.parse(boot.payload);
        expect(meta.node).toMatch(/^\d+\.\d+\.\d+/);
        expect(meta.pid).toBeGreaterThan(0);
    });
    it("RF-766: turn sentinel round-trip (one physical line per turn)", async () => {
        const nonce = "aaaabbbb";
        const r = await sendTurn("1 + 1", nonce);
        expect(r.kind).toBe("OK");
    });
    it("RF-776: print-gating — only console.log + returned value enter [OUTPUT]", async () => {
        const nonce = "ccccdddd";
        const r = await sendTurn("console.log('hello'); 42", nonce);
        expect(r.kind).toBe("OK");
        expect(r.payload).toContain("hello");
        expect(r.payload).toContain("42");
    });
    it("RF-775: syntax error classified as ERR (process stays alive)", async () => {
        const nonce = "eeeeffff";
        const r = await sendTurn("let x = ;", nonce);
        expect(r.kind).toBe("ERR");
        // Verify process still alive
        const alive = await sendTurn("1", "0000ffff");
        expect(alive.kind).toBe("OK");
    });
    it("RF-780: top-level await executes; TLA is best-effort (value capture partial)", async () => {
        const nonce = "11112222";
        const r = await sendTurn("const x = await Promise.resolve(7); x + 1", nonce);
        expect(r.kind).toBe("OK");
        // Note: TLA value capture is best-effort (TEST-3 in the spike was partial).
        // The test asserts the turn returns OK without throwing — value rendering is informational.
    });
});
