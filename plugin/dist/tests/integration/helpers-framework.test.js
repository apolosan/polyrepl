import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-33/RF-34/RNF-19: framework contract, lifecycle and purity of the helper library.
// @slow: real lua subprocess per test (~30-80ms) — legitimate subprocess integration case.
const here = path.dirname(fileURLToPath(import.meta.url));
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hfw-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
describe("helpers framework (RF-33)", () => {
    it("RF-33: helpers.list() enumerates registered helpers with name and summary", async () => {
        const r = await run("local l = helpers.list()\n" +
            "local names = {}\nfor _, h in ipairs(l) do names[#names+1] = h.name .. '|' .. tostring(h.summary ~= nil) end\n" +
            'return tostring(#l >= 15), tostring(table.concat(names, ","):find("fs%.read_file|true") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-33: helpers.help(name) returns documentation containing the helper name and its params", async () => {
        const r = await run('local h = helpers.help("fs.read_file")\n' +
            'return tostring(type(h) == "string" and h:find("fs%.read_file") ~= nil and h:find("path") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-33: helpers.search(kw) finds helpers by keyword in name or summary", async () => {
        const r = await run('local l = helpers.search("json")\n' +
            'local found = false\nfor _, h in ipairs(l) do if h.name == "json.decode" then found = true end end\n' +
            "return tostring(found)");
        expect(r.ok && r.returns).toEqual(["true"]);
    });
    it("RF-33: calling an unknown helper returns (nil, err) and never throws", async () => {
        const r = await run('local v, err = helpers.call("nope.nope", {})\n' +
            'return tostring(v == nil), tostring(type(err) == "string" and err:find("nope") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-33: missing required param fails validation BEFORE dispatch and names the param", async () => {
        const r = await run('local v, err = helpers.call("fs.read_file", {})\n' +
            'return tostring(v == nil), tostring(err ~= nil and err:find("path") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-33: a helper whose fn raises is contained by the dispatcher; the session stays alive", async () => {
        const r = await run('helpers.register({ name = "test.boom", pack = "test", summary = "raises", params = {}, fn = function() error("boom") end })\n' +
            'local v, err = helpers.call("test.boom", {})\n' +
            "local v2, err2 = test.boom()\n" +
            'return tostring(v == nil and err ~= nil and err:find("boom") ~= nil),\n' +
            '       tostring(v2 == nil and err2 ~= nil and err2:find("boom") ~= nil)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
        const alive = await run('return "alive"');
        expect(alive.ok && alive.returns).toEqual(["alive"]);
    });
});
describe("helpers lifecycle (RF-34, RNF-19)", () => {
    it("RF-34: helpers are available on turn 1 and after crash/respawn", async () => {
        const r1 = await run('return tostring(type(helpers) == "table" and type(fs) == "table")');
        expect(r1.ok && r1.returns).toEqual(["true"]);
        session.simulateCrash();
        const r2 = await run('return tostring(type(helpers) == "table" and type(web) == "table" and type(mcp) == "table")');
        expect(r2.ok && r2.returns).toEqual(["true"]);
    });
    it("RNF-19: no helpers source requires an external Lua module (pure stdlib)", () => {
        const loader = fs.readFileSync(path.join(here, "../../src/lua/helpers.lua"), "utf8");
        expect(loader).not.toMatch(/\brequire\b/);
        const dir = path.join(here, "../../src/lua/helpers");
        for (const entry of fs.readdirSync(dir)) {
            if (!entry.endsWith(".lua"))
                continue;
            const src = fs.readFileSync(path.join(dir, entry), "utf8");
            expect(src, entry).not.toMatch(/\brequire\b/);
        }
    });
});
