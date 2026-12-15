// RF-768/RF-200/RF-95/RNF-24: the JS snapshot snippets are GENERATED code and must
// actually execute inside the REAL bridge (RF-01: one physical line per turn).
//
// Field regression under test: restoreSnippet/dumpSnippet embedded `//` line comments
// inside a single-physical-line body. With no newline to end them, the comments swallowed
// every following statement, so `new AsyncFunction(...)` threw
// "SyntaxError: Unexpected token ')'" and the session died with
// "JSREPL: turn failed: snapshot restore failed: Error: SyntaxError: Unexpected token ')'".
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { JsBackend } from "../../src/repl/backend-js.js";
const BRIDGE = path.resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
const RET_PREFIX = "<<JSREPL_RET>>";
const AsyncFunctionCtor = Object.getPrototypeOf(async function () { }).constructor;
/** Minimal harness: one bridge process per test, one turn per send(). */
class JsBridgeHarness {
    proc;
    buf = "";
    rets = [];
    seq = 0;
    pending = new Map();
    constructor() {
        this.proc = spawn("node", [BRIDGE], { stdio: ["pipe", "pipe", "pipe"] });
        this.proc.stdout.on("data", (chunk) => this.consume(chunk.toString("utf8")));
        this.proc.stderr.resume();
    }
    consume(text) {
        this.buf += text;
        for (;;) {
            const nl = this.buf.indexOf("\n");
            if (nl < 0)
                return;
            const line = this.buf.slice(0, nl).trim();
            this.buf = this.buf.slice(nl + 1);
            if (line.length === 0)
                continue;
            if (line.startsWith(RET_PREFIX)) {
                this.rets.push(Buffer.from(line.slice(RET_PREFIX.length), "hex").toString("utf8"));
                continue;
            }
            const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line);
            if (!m)
                continue;
            const nonce = m[1];
            const wait = this.pending.get(nonce);
            if (!wait)
                continue; // boot handshake carries a random nonce
            this.pending.delete(nonce);
            clearTimeout(wait.timer);
            const returns = this.rets;
            this.rets = [];
            wait.resolve({
                kind: m[2],
                payload: m[3] ? Buffer.from(m[3], "hex").toString("utf8") : "",
                returns,
            });
        }
    }
    send(code) {
        this.seq += 1;
        const nonce = this.seq.toString(16).padStart(8, "0");
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(nonce);
                reject(new Error(`bridge turn timeout (${nonce})`));
            }, 15_000);
            this.pending.set(nonce, { resolve, reject, timer });
            this.rets = [];
            this.proc.stdin.write(`<<JSREPL:${nonce}:OK:${Buffer.from(code, "utf8").toString("hex")}>>\n`);
        });
    }
    kill() {
        for (const wait of this.pending.values()) {
            clearTimeout(wait.timer);
            wait.reject(new Error("bridge killed"));
        }
        this.pending.clear();
        try {
            this.proc.kill();
        }
        catch {
            /* already gone */
        }
    }
}
const backend = new JsBackend();
let tmp;
let snapPath;
let jsonPath;
let bridge;
const writeNative = (state) => fs.writeFileSync(snapPath, "AGENT_STATE=" + JSON.stringify(state), "utf8");
const writeZstdJson = (state) => fs.writeFileSync(jsonPath, zlib.zstdCompressSync(Buffer.from(JSON.stringify(state), "utf8")));
beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-snips-"));
    snapPath = path.join(tmp, "agent_state.js");
    jsonPath = path.join(tmp, "agent_state.json");
    bridge = new JsBridgeHarness();
});
afterEach(() => {
    bridge.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
});
describe("RF-768: JS snapshot snippets execute in the real bridge", () => {
    it("RF-768/RF-01: restoreSnippet compiles and runs (no line-comment poisoning)", async () => {
        writeNative({ alpha: 1, beta: "two" });
        const snip = backend.restoreSnippet(snapPath, "aaaa0001", { jsonPath });
        expect(snip.includes("\n")).toBe(false);
        // A `//` anywhere in a one-physical-line body would comment out the rest of it.
        expect(snip).not.toContain("//");
        expect(() => new AsyncFunctionCtor("AGENT_STATE", "helpers", snip)).not.toThrow();
        const r = await bridge.send(snip);
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.alpha) + '/' + AGENT_STATE.beta");
        expect(probe.kind).toBe("OK");
        expect(probe.payload).toContain("1/two");
    });
    it("RF-768/RF-01: dumpSnippet compiles and runs (single physical line, no line comments)", async () => {
        const snip = backend.dumpSnippet(snapPath, "aaaa0002", { jsonPath });
        expect(snip.includes("\n")).toBe(false);
        expect(snip).not.toContain("//");
        expect(() => new AsyncFunctionCtor("AGENT_STATE", "helpers", snip)).not.toThrow();
        const r = await bridge.send(snip);
        expect(r.kind).toBe("OK");
    });
    it("RF-768: dumpSnippet writes the native snapshot and reports count + keys through RET", async () => {
        await bridge.send("AGENT_STATE.zeta = 1; AGENT_STATE.alpha = 'a'");
        const r = await bridge.send(backend.dumpSnippet(snapPath, "aaaa0003", { jsonPath }));
        expect(r.kind).toBe("OK");
        const raw = fs.readFileSync(snapPath, "utf8");
        expect(raw.startsWith("AGENT_STATE=")).toBe(true);
        expect(JSON.parse(raw.replace(/^AGENT_STATE=/, ""))).toEqual({ zeta: 1, alpha: "a" });
        expect(r.returns[0]).toBe("2");
        expect((r.returns[1] ?? "").split(",").sort()).toEqual(["alpha", "zeta"]);
    });
    it("RF-200: dumpSnippet writes plain UTF-8 JSON to the shared state file", async () => {
        await bridge.send("AGENT_STATE.onlyJson = 'bridge'");
        const r = await bridge.send(backend.dumpSnippet(snapPath, "aaaa0004", { jsonPath }));
        expect(r.kind).toBe("OK");
        const buf = fs.readFileSync(jsonPath);
        expect([buf[0], buf[1], buf[2], buf[3]]).not.toEqual([0x28, 0xb5, 0x2f, 0xfd]);
        const decoded = JSON.parse(buf.toString("utf8"));
        expect(decoded.onlyJson).toBe("bridge");
    });
    it("RF-95/RF-200: dump merges another REPL keys and drops unsupported JS values", async () => {
        fs.writeFileSync(jsonPath, JSON.stringify({ fromPython: "keep", same: "old" }), "utf8");
        await bridge.send("AGENT_STATE.same = 'new'; AGENT_STATE.discardFn = function () { return 1 }; AGENT_STATE.badNumber = NaN");
        const r = await bridge.send(backend.dumpSnippet(snapPath, "aaaa0004b", { jsonPath }));
        expect(r.kind).toBe("OK");
        const decoded = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        expect(decoded).toMatchObject({ fromPython: "keep", same: "new" });
        expect(decoded).not.toHaveProperty("discardFn");
        expect(decoded).not.toHaveProperty("badNumber");
    });
    it("RF-200: dumpSnippet without jsonPath still persists the native snapshot", async () => {
        await bridge.send("AGENT_STATE.solo = 7");
        const r = await bridge.send(backend.dumpSnippet(snapPath, "aaaa0005"));
        expect(r.kind).toBe("OK");
        expect(fs.existsSync(jsonPath)).toBe(false);
        expect(fs.readFileSync(snapPath, "utf8")).toContain('"solo": 7');
    });
});
describe("RF-200/RF-95: cross-REPL restore merges the canonical JSON with the native snapshot", () => {
    it("RF-200: restore merges keys from the zstd-compressed agent_state.json", async () => {
        writeNative({ alpha: 1 });
        writeZstdJson({ beta: "from-zstd", gamma: 3 });
        const r = await bridge.send(backend.restoreSnippet(snapPath, "bbbb0001", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("JSON.stringify([AGENT_STATE.alpha, AGENT_STATE.beta, AGENT_STATE.gamma])");
        expect(probe.payload).toContain('[1,"from-zstd",3]');
    });
    it("RF-200: restore also accepts a plain (non-zstd) agent_state.json", async () => {
        writeNative({ alpha: 1 });
        fs.writeFileSync(jsonPath, JSON.stringify({ plain: true }), "utf8");
        const r = await bridge.send(backend.restoreSnippet(snapPath, "bbbb0002", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.plain)");
        expect(probe.payload).toContain("true");
    });
    it("RF-95: keys present only in agent_state.json survive the restore (no data loss)", async () => {
        writeNative({ alpha: 1 }); // native snapshot is older: no `jsonOnly` key
        writeZstdJson({ jsonOnly: "kept", alpha: 99 });
        const r = await bridge.send(backend.restoreSnippet(snapPath, "bbbb0003", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.jsonOnly) + '/' + String(AGENT_STATE.alpha)");
        expect(probe.payload).toContain("kept/99");
    });
    it("RF-95: dump then restore across two bridge processes round-trips nested/unicode values", async () => {
        const tricky = { text: "acentuação/emoji 🚀/quote\"", nested: { deep: [1, 2, { k: "v" }] } };
        await bridge.send(`globalThis.__seed = ${JSON.stringify(JSON.stringify(tricky))}`);
        await bridge.send("AGENT_STATE.payload = JSON.parse(globalThis.__seed)");
        const dumped = await bridge.send(backend.dumpSnippet(snapPath, "bbbb0004", { jsonPath }));
        expect(dumped.kind).toBe("OK");
        const second = new JsBridgeHarness();
        try {
            const restored = await second.send(backend.restoreSnippet(snapPath, "bbbb0005", { jsonPath }));
            expect(restored.kind).toBe("OK");
            const probe = await second.send("JSON.stringify(AGENT_STATE.payload)");
            expect(probe.kind).toBe("OK");
            expect(JSON.parse(probe.payload.split("\n").pop())).toEqual(tricky);
        }
        finally {
            second.kill();
        }
    });
    it("RF-03: in-process keys win over the disk snapshot after restore", async () => {
        writeNative({ keep: "disk", shared: "disk" });
        writeZstdJson({ shared: "json" });
        await bridge.send("AGENT_STATE.shared = 'memory'");
        const r = await bridge.send(backend.restoreSnippet(snapPath, "bbbb0006", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.keep) + '/' + String(AGENT_STATE.shared)");
        expect(probe.payload).toContain("disk/memory");
    });
});
describe("RNF-24: restore stays fail-safe (Lua pcall parity)", () => {
    it("RNF-24: a missing agent_state.json falls through to the native snapshot", async () => {
        writeNative({ native: "yes" });
        const r = await bridge.send(backend.restoreSnippet(snapPath, "cccc0001", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.native)");
        expect(probe.payload).toContain("yes");
    });
    it("RNF-24: a corrupt zstd agent_state.json falls through to the native snapshot", async () => {
        writeNative({ native: "yes" });
        fs.writeFileSync(jsonPath, Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.from("garbage")]));
        const r = await bridge.send(backend.restoreSnippet(snapPath, "cccc0002", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.native)");
        expect(probe.payload).toContain("yes");
    });
    it("RNF-24: a corrupt native snapshot degrades instead of killing the session", async () => {
        fs.writeFileSync(snapPath, "AGENT_STATE={not valid json", "utf8");
        writeZstdJson({ fromJson: "survives" });
        const r = await bridge.send(backend.restoreSnippet(snapPath, "cccc0003", { jsonPath }));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("String(AGENT_STATE.fromJson)");
        expect(probe.kind).toBe("OK");
        expect(probe.payload).toContain("survives");
    });
    it("RNF-24: a corrupt native snapshot with no jsonPath leaves the session usable", async () => {
        fs.writeFileSync(snapPath, "", "utf8");
        const r = await bridge.send(backend.restoreSnippet(snapPath, "cccc0004"));
        expect(r.kind).toBe("OK");
        const probe = await bridge.send("AGENT_STATE.after = 'alive'; String(AGENT_STATE.after)");
        expect(probe.kind).toBe("OK");
        expect(probe.payload).toContain("alive");
    });
});
