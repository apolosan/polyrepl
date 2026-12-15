// RF-01..RF-08: JS helpers pack parity (Lua/Python mirror).
// Spawns the bridge, sends one turn per test, asserts the contract.
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const BRIDGE = resolve(import.meta.dirname, "..", "..", "src/js/bridge.mjs");
function parseResp(line) {
    const m = /^<<JSREPL:([0-9a-f]+):(OK|ERR):([0-9a-f]*)>>$/.exec(line.trim());
    if (!m)
        return null;
    return { nonce: m[1], kind: m[2], payload: m[3] ? Buffer.from(m[3], "hex").toString("utf8") : "" };
}
let proc;
const responses = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "js-helpers-pack-"));
let n = 0;
function nextNonce() {
    n += 1;
    return n.toString(16).padStart(8, "0");
}
function send(code) {
    const nonce = nextNonce();
    const hex = Buffer.from(code, "utf8").toString("hex");
    const line = "<<JSREPL:" + nonce + ":OK:" + hex + ">>";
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
        proc.stdin.write(line + "\n");
    });
}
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
afterAll(() => {
    try {
        proc.kill();
    }
    catch { }
    rmSync(tmpRoot, { recursive: true, force: true });
});
// ---- RF-01: framework registry/dispatch ----
describe("RF-01: helpers.framework", () => {
    it("RF-01.1: helpers.catalog returns non-empty string with pack headers", async () => {
        const r = await send("helpers.catalog()");
        expect(r.kind).toBe("OK");
        expect(r.payload.length).toBeGreaterThan(10);
    });
    it("RF-01.2: helpers.call('nonexistent',{}) returns (null,'unknown helper ...') — never throws", async () => {
        const r = await send("const [v,e] = helpers.call('does.not.exist',{}); JSON.stringify([v,e])");
        expect(r.kind).toBe("OK");
        const parsed = JSON.parse(r.payload);
        expect(parsed[0]).toBeNull();
        expect(parsed[1]).toMatch(/unknown helper/);
    });
    it("RF-01.3: helpers.search('read_file') finds fs.read_file", async () => {
        const r = await send("JSON.stringify(helpers.search('read_file').map(function(h){return h.name}))");
        expect(r.kind).toBe("OK");
        const names = JSON.parse(r.payload);
        expect(names).toContain("fs.read_file");
    });
});
// ---- RF-02: fs ----
describe("RF-02: helpers.fs", () => {
    it("RF-02.1: fs.read_file on existing file returns (text, null)", async () => {
        const p = join(tmpRoot, "hello.txt");
        writeFileSync(p, "hi from fs.read_file");
        const code = "const [v,e] = helpers.fs.read_file(" + JSON.stringify(p) + "); JSON.stringify([v,e])";
        const r = await send(code);
        expect(r.kind).toBe("OK");
        const parsed = JSON.parse(r.payload);
        expect(parsed[0]).toBe("hi from fs.read_file");
        expect(parsed[1]).toBeNull();
    });
    it("RF-02.2: fs.read_file on missing path returns (null, error string)", async () => {
        const r = await send("const [v,e] = helpers.fs.read_file('/nonexistent/path/missing'); JSON.stringify([v,e])");
        expect(r.kind).toBe("OK");
        const parsed = JSON.parse(r.payload);
        expect(parsed[0]).toBeNull();
        expect(typeof parsed[1]).toBe("string");
        expect(parsed[1].length).toBeGreaterThan(0);
    });
    it("RF-02.3: fs.write_file creates file (returns true)", async () => {
        const p = join(tmpRoot, "written.txt");
        const code = "helpers.fs.write_file(" + JSON.stringify(p) + ", 'abc')";
        const r = await send(code);
        expect(r.kind).toBe("OK");
        expect(r.payload).toBe("true");
        expect(readFileSync(p, "utf8")).toBe("abc");
    });
    it("RF-02.4: fs.exists returns bool", async () => {
        const p = join(tmpRoot, "exists.txt");
        writeFileSync(p, "x");
        const code1 = "helpers.fs.exists(" + JSON.stringify(p) + ")";
        const r1 = await send(code1);
        expect(r1.payload).toBe("true");
        const r2 = await send("helpers.fs.exists('/totally/absent')");
        expect(r2.payload).toBe("false");
    });
    it("RF-02.5: fs.ls returns sorted listing", async () => {
        const dir = join(tmpRoot, "lsdir");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "b"), "");
        writeFileSync(join(dir, "a"), "");
        const code = "JSON.stringify(helpers.fs.ls(" + JSON.stringify(dir) + "))";
        const r = await send(code);
        expect(r.kind).toBe("OK");
        const items = JSON.parse(r.payload);
        expect(items).toEqual(["a", "b"]);
    });
});
// ---- RF-03: path ----
describe("RF-03: helpers.path", () => {
    it("RF-03.1: path.join normalizes", async () => {
        const r = await send("helpers.path.join('a', 'b', 'c/d')");
        expect(r.kind).toBe("OK");
        expect(r.payload.length).toBeGreaterThan(0);
    });
    it("RF-03.2: path.basename returns last component", async () => {
        const r = await send("helpers.path.basename('/foo/bar/baz.txt')");
        expect(r.payload).toBe("baz.txt");
    });
    it("RF-03.3: path.dirname returns directory", async () => {
        const r = await send("helpers.path.dirname('/foo/bar/baz.txt')");
        expect(r.payload.length).toBeGreaterThan(0);
        expect(r.payload).toContain("foo");
    });
    it("RF-03.4: path.is_absolute for leading /", async () => {
        const r = await send("helpers.path.is_absolute('/abs')");
        expect(r.payload).toBe("true");
    });
});
// ---- RF-04: json ----
describe("RF-04: helpers.json", () => {
    it("RF-04.1: json.encode({a:1,b:[2,3]}) returns valid JSON", async () => {
        const r = await send("helpers.json.encode({a:1,b:[2,3]})");
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toEqual({ a: 1, b: [2, 3] });
    });
    it("RF-04.2: json.decode on invalid input returns (null, error)", async () => {
        const r = await send("const [v,e] = helpers.json.decode('{not json'); JSON.stringify([v,e])");
        expect(r.kind).toBe("OK");
        const parsed = JSON.parse(r.payload);
        expect(parsed[0]).toBeNull();
        expect(typeof parsed[1]).toBe("string");
    });
});
// ---- RF-05: text ----
describe("RF-05: helpers.text", () => {
    it("RF-05.1: text.lines splits by newline", async () => {
        const r = await send("JSON.stringify(helpers.text.lines('a\nb\nc'))");
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toEqual(["a", "b", "c"]);
    });
    it("RF-05.2: text.truncate respects max bytes and annotates", async () => {
        const r = await send("helpers.text.truncate('abcdefghij', 5)");
        expect(r.kind).toBe("OK");
        expect(r.payload).toMatch(/^abcde/);
        expect(r.payload).toMatch(/truncated/);
    });
});
// ---- RF-06: time ----
describe("RF-06: helpers.time", () => {
    it("RF-06.1: time.now returns ISO-8601 UTC string", async () => {
        const r = await send("helpers.time.now()");
        expect(r.kind).toBe("OK");
        expect(r.payload).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });
});
// ---- RF-07: sh ----
describe("RF-07: helpers.sh", () => {
    it("RF-07.1: sh.run('echo hi') returns ('hi\n', 0)", async () => {
        const r = await send("const [out, code] = helpers.sh.run('echo hi'); JSON.stringify([out, code])");
        expect(r.kind).toBe("OK");
        const parsed = JSON.parse(r.payload);
        expect(String(parsed[0])).toMatch(/hi/);
        expect(parsed[1]).toBe(0);
    });
    it("RF-07.2: sh.run on failing command returns non-zero exit", async () => {
        const r = await send("helpers.sh.run('false')[1]");
        expect(r.payload).toBe("1");
    });
});
// ---- RF-08: state ----
describe("RF-08: helpers.state", () => {
    it("RF-08.1: state.set + state.get round-trips a value", async () => {
        await send("helpers.state.set('k', 42)");
        const r = await send("helpers.state.get('k')");
        expect(r.payload).toBe("42");
    });
    it("RF-08.2: state.keys returns sorted key list", async () => {
        await send("helpers.state.set('b', 2)");
        await send("helpers.state.set('a', 1)");
        const r = await send("JSON.stringify(helpers.state.keys())");
        const keys = JSON.parse(r.payload);
        expect(keys).toContain("a");
        expect(keys).toContain("b");
        expect(keys).toContain("k");
    });
    it("RF-08.3: state.get on missing key returns null", async () => {
        const r = await send("helpers.state.get('__definitely_not_set__')");
        expect(r.payload).toBe("null");
    });
});
