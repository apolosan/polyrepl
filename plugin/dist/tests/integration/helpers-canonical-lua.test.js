// tests/integration/helpers-canonical-lua.test.ts
// RF-HELPER-PARITY: the Lua backend must satisfy the canonical catalog
// signatures in src/repl/helper-catalog.ts — varargs path.join and an
// object-aware json.pretty included. Regression battery for the Lua-side
// "helper exists but does not work" class of bugs.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ReplSession } from "../../src/repl/session.js";
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-canonical-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 15_000 });
describe("RF-HELPER-PARITY (Lua): canonical helper behaviour", () => {
    it("path.join accepts the canonical varargs signature and the parts table", async () => {
        const r = await run(`return path.join('a', 'b', 'c'), path.join({ 'a', 'b', 'c' })`);
        expect(r.ok).toBe(true);
        if (!r.ok)
            throw new Error(r.error);
        expect(r.returns[0]).toBe("a/b/c");
        expect(r.returns[1]).toBe("a/b/c");
    });
    it("json.pretty renders objects (not [] only) and arrays", async () => {
        const r = await run(`local o = json.pretty('{"a":1,"b":[1,2]}')\n` +
            `local a = json.pretty('[1,2,3]')\n` +
            `local round, err = json.decode(o)\n` +
            `return o, a, tostring(round.b[2]), tostring(err)`);
        expect(r.ok).toBe(true);
        if (!r.ok)
            throw new Error(r.error);
        const [obj, arr, second, err] = r.returns;
        expect(obj).toContain('"a": 1');
        expect(obj).toContain("[\n    1,\n    2\n  ]");
        expect(arr).toContain("[\n  1,\n  2,\n  3\n]");
        expect(second).toBe("2");
        expect(err).toBe("nil");
    });
    it("crypto.sha256 matches the canonical vector and crypto.random_uuid is a v4 UUID", async () => {
        const r = await run(`local h = crypto.sha256('abc')\n` +
            `local u = crypto.random_uuid()\n` +
            `return h, tostring(u):match('^%x%x%x%x%x%x%x%x%-%x%x%x%x%-4%x%x%x%-[89ab]%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$') ~= nil`);
        expect(r.ok).toBe(true);
        if (!r.ok)
            throw new Error(r.error);
        expect(r.returns[0]).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(r.returns[1]).toBe("true");
    });
    it("the canonical helpers appear in the runtime catalog", async () => {
        const r = await run(`local c = helpers.catalog()\nreturn c`);
        expect(r.ok).toBe(true);
        if (!r.ok)
            throw new Error(r.error);
        const catalog = String(r.returns[0] ?? "");
        for (const name of ["fs.read_file", "json.pretty", "path.join", "sh.has", "crypto.random_uuid"]) {
            expect(catalog, `${name} missing from helpers.catalog()`).toContain(name);
        }
    });
});
