// Shared JSREPL bridge harness for helper tests (spawns src/js/bridge.mjs).
// RF-JSH-01..: every helper test drives the REAL bridge process, not a mock.
// RF-JSH-17: the harness also speaks the host-call channel (REQ frames + resume replies).
import { spawn } from "node:child_process";
import { resolve } from "node:path";
export const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
const US = String.fromCharCode(1);
export class JsBridge {
    timeoutMs;
    proc;
    responses = [];
    rawLines = [];
    n = 0;
    /** Cross-chunk line buffer: the boot frame is ~38 KB and pipes split it. */
    lineBuffer = "";
    requests = [];
    reply = null;
    constructor(timeoutMs = 30000, env) {
        this.timeoutMs = timeoutMs;
        this.proc = spawn("node", [BRIDGE], {
            stdio: ["pipe", "pipe", "pipe"],
            env: env ? { ...process.env, ...env } : process.env,
        });
        this.proc.stdout.on("data", (chunk) => {
            this.lineBuffer += chunk.toString("utf8");
            for (;;) {
                const nl = this.lineBuffer.indexOf("\n");
                if (nl < 0)
                    break;
                const line = this.lineBuffer.slice(0, nl);
                this.lineBuffer = this.lineBuffer.slice(nl + 1);
                if (!line.trim())
                    continue;
                this.rawLines.push(line);
                const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR|REQ):([0-9a-f]*)>>$/.exec(line.trim());
                if (!m)
                    continue;
                const kind = m[2];
                const payload = m[3] ? Buffer.from(m[3], "hex").toString("utf8") : "";
                if (kind === "REQ") {
                    const parts = payload.split(US);
                    const req = { nonce: m[1], kind: parts[0] ?? "", prompt: parts.slice(1).join(US) };
                    this.requests.push(req);
                    this.answer(req);
                    continue;
                }
                this.responses.push({ nonce: m[1], kind: kind, payload });
            }
        });
    }
    /** Emulate the polyrepl host answering a mid-turn request (RF-JSH-17). */
    onRequest(fn) { this.reply = fn; }
    answer(req) {
        if (!this.reply)
            return; // leave the call pending so a test can inspect the request shape
        const nonce = (++this.n).toString(16).padStart(8, "0");
        let frame;
        try {
            const text = this.reply(req);
            frame = "<<JSREPL:" + nonce + ":OK:" + Buffer.from(text, "utf8").toString("hex") + ">>";
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            frame = "<<JSREPL:" + nonce + ":ERR:" + Buffer.from(msg, "utf8").toString("hex") + ">>";
        }
        this.proc.stdin.write(frame + "\n");
    }
    async boot() {
        const deadline = Date.now() + this.timeoutMs;
        while (Date.now() < deadline) {
            if (this.responses.length > 0)
                return;
            await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error("bridge boot timeout");
    }
    async send(code) {
        const nonce = (++this.n).toString(16).padStart(8, "0");
        const line = "<<JSREPL:" + nonce + ":OK:" + Buffer.from(code, "utf8").toString("hex") + ">>\n";
        const deadline = Date.now() + this.timeoutMs;
        this.proc.stdin.write(line);
        while (Date.now() < deadline) {
            const found = this.responses.find((r) => r.nonce === nonce);
            if (found)
                return found;
            await new Promise((r) => setTimeout(r, 15));
        }
        throw new Error("turn timeout for nonce " + nonce);
    }
    /** Every line written to stdout that was NOT a well-formed sentinel frame. */
    protocolLeaks() {
        return this.rawLines.filter((l) => !/^<<JSREPL:[0-9a-f]+:(OK|ERR|REQ):[0-9a-f]*>>$/.test(l.trim()));
    }
    kill() { try {
        this.proc.kill();
    }
    catch { /* already gone */ } }
}
/** Boots a bridge, runs fn, always kills the process. */
export async function withBridge(fn, env) {
    const bridge = new JsBridge(30000, env);
    try {
        await bridge.boot();
        return await fn(bridge);
    }
    finally {
        bridge.kill();
    }
}
