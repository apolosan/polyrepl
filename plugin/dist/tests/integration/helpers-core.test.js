import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-36/37/40/42: sh, json, text and state helper packs. Real session, no mocks.
// @slow: real lua subprocess per test (~30-80ms) — legitimate subprocess integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hcore-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
describe("sh pack (RF-36)", () => {
    it("RF-36: sh.run captures stdout and the real exit code", async () => {
        const r = await run(`local out, code = sh.run("printf 'hi'")\n` +
            `local out2, code2 = sh.run("printf 'x'; exit 3")\n` +
            `return tostring(out == "hi" and code == 0), tostring(code2 == 3)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-36: sh.has detects present and absent executables", async () => {
        const r = await run(`return tostring(sh.has("sh")), tostring(sh.has("definitely-not-a-bin-xyz"))`);
        expect(r.ok && r.returns).toEqual(["true", "false"]);
    });
});
describe("json pack (RF-37)", () => {
    it("RF-37: encode/decode roundtrip preserves nested tables, arrays and hostile strings", async () => {
        const r = await run('local original = { deep = { list = { 1, 2, 3 }, flag = true }, s = "quo\\"ted\\nnew\\tline" }\n' +
            "local enc, e1 = json.encode(original)\n" +
            "local dec, e2 = json.decode(enc)\n" +
            'return tostring(e1 == nil and e2 == nil),\n' +
            '       tostring(dec.s == original.s and dec.deep.flag == true and dec.deep.list[3] == 3)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-37: decoding invalid JSON returns (nil, err), never throws", async () => {
        const r = await run('local v, err = json.decode("{bad json")\n' +
            'return tostring(v == nil), tostring(type(err) == "string")');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
});
describe("text pack (RF-40)", () => {
    it("RF-40: peek shows the first n lines and reports the total without dumping the body", async () => {
        const r = await run('local big = {}\nfor i = 1, 100 do big[#big+1] = "L" .. i end\nlocal s = table.concat(big, "\\n")\n' +
            'local p = text.peek(s, 3)\n' +
            'return tostring(p:find("L1\\nL2\\nL3") ~= nil and p:find("100") ~= nil and not p:find("L50"))');
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-40: grep finds matching lines with context", async () => {
        const r = await run('local s = "alpha\\nbeta\\ngamma\\ndelta"\n' +
            'local hits = text.grep(s, "gamma", 1)\n' +
            'return tostring(hits:find("gamma") ~= nil and hits:find("beta") ~= nil and hits:find("delta") ~= nil and hits:find("alpha") == nil)');
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-40: truncate annotates when content exceeds the budget", async () => {
        const r = await run('local t = text.truncate(string.rep("x", 500), 100)\n' +
            'return tostring(#t < 200 and t:find("truncat") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true"]);
    });
});
describe("state pack (RF-42)", () => {
    it("RF-42: state.set/get walk nested paths inside AGENT_STATE", async () => {
        const r = await run('state.set("session.cfg.depth", 7)\n' +
            'return tostring(state.get("session.cfg.depth") == 7), tostring(AGENT_STATE.session.cfg.depth == 7)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-42: log_append + log_tail roundtrip through .agent/events.log", async () => {
        const r = await run('local ok, e1 = state.log_append({ event = "helper_probe", marker = "mk-123" })\n' +
            'local tail, e2 = state.log_tail(1)\n' +
            'return tostring(ok == true and e1 == nil and e2 == nil),\n' +
            '       tostring(type(tail) == "table" and #tail == 1 and tail[1].marker == "mk-123")');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
        // The event must really be on disk (no parallel reality).
        const log = fs.readFileSync(path.join(root, ".agent", "events.log"), "utf8");
        expect(log).toContain("helper_probe");
    });
});
