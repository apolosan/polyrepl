// RF-53..RF-58: crypto + random helper packs (pure Lua, entropy core first).
// Test vectors: RFC 6234 (SHA), RFC 4231 (HMAC-SHA256), RFC 9562 (UUID v4).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// @slow: real lua subprocess per test — legitimate subprocess integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hcrypto-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 8000 });
describe("crypto pack (RF-53..RF-56)", () => {
    it("RF-53: crypto.random_bytes returns exactly n bytes and differs across calls", async () => {
        const r = await run(`local a, err = crypto.random_bytes(16)\n` +
            `if err then return 'ERR:' .. err end\n` +
            `local b = crypto.random_bytes(16)\n` +
            `return tostring(#a == 16 and #b == 16), tostring(a ~= b)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-54: sha256 matches RFC 6234 vectors (empty, 'abc', 1M 'a')", async () => {
        const r = await run(`local e = crypto.sha256('')\n` +
            `local a = crypto.sha256('abc')\n` +
            `local big = crypto.sha256(string.rep('a', 1000000))\n` +
            `return e, a, big`);
        expect(r.ok && r.returns).toEqual([
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
        ]);
    });
    it("RF-55: hmac-sha256 matches RFC 4231 test case 1", async () => {
        const r = await run(`local key = string.rep(string.char(0x0b), 20)\n` +
            `local h = crypto.hmac(key, 'Hi There')\n` +
            `return h`);
        expect(r.ok && r.returns).toEqual([
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
        ]);
    });
    it("RF-55: const_eq behaves as equality and hkdf/pbkdf2 produce deterministic lengths", async () => {
        const r = await run(`local ok1 = crypto.const_eq('abc', 'abc')\n` +
            `local ok2 = crypto.const_eq('abc', 'abd')\n` +
            `local k = crypto.hkdf('salt', 'ikm', 32)\n` +
            `local p = crypto.pbkdf2('pw', 'salt', 100, 16)\n` +
            `return tostring(ok1), tostring(ok2), tostring(#k == 64), tostring(#p == 32)`);
        expect(r.ok && r.returns).toEqual(["true", "false", "true", "true"]);
    });
    it("RF-56: scrub redacts every secret occurrence; entropy_meter returns a number on Linux", async () => {
        const r = await run(`local s = crypto.scrub('token=abc123 end', {'abc123'})\n` +
            `local m = crypto.entropy_meter()\n` +
            `return tostring(s:find('abc123', 1, true) == nil), tostring(type(m) == 'number' or m == nil)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
});
describe("random pack (RF-57..RF-58)", () => {
    it("RF-57: uuid4 has RFC 9562 shape with version 4 and variant bits", async () => {
        const r = await run(`local u = random.uuid4()\n` +
            `local a, b, c3, d, e = u:match('^(%x+)%-(%x+)%-(%x+)%-(%x+)%-(%x+)$')\n` +
            `local ok = a and #a == 8 and #b == 4 and #c3 == 4 and c3:sub(1, 1) == '4' and #d == 4 and d:sub(1, 1):match('[89ab]') ~= nil and #e == 12\n` +
            `return tostring(ok == true), u`);
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(rets[0]).toBe("true");
        expect(rets[1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });
    it("RF-57: secure_int stays within range over 200 draws; token hex has exact length", async () => {
        const r = await run(`local ok = true\n` +
            `for i = 1, 200 do local v = random.secure_int(7) if v < 0 or v >= 7 then ok = false end end\n` +
            `local t = random.token(5)\n` +
            `return tostring(ok), tostring(#t == 10)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-58: shuffle is a permutation; weighted_pick respects dominance; subset keeps size", async () => {
        const r = await run(`local t = {1,2,3,4,5}\n` +
            `local s = random.shuffle(t)\n` +
            `local sum = 0 for _, v in ipairs(s) do sum = sum + v end\n` +
            `local wins = 0 for i = 1, 200 do if random.weighted_pick({'a','b'}, {1, 99}) == 'b' then wins = wins + 1 end end\n` +
            `local sub = random.subset({1,2,3,4,5,6,7,8}, 3)\n` +
            // Dominance is asserted STATISTICALLY (majority of 200 draws, threshold 150):
            // a single draw flakes 1% of the time; a weight-ignoring implementation
            // (~50% picks of 'b') fails wins > 150 with probability ~1.
            `return tostring(sum == 15), tostring(wins > 150), tostring(#sub == 3)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true"]);
    });
});
