// RF-62..RF-65: sh/state/sys/bench/assertion/web packs (wave 4-5 of the catalog).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// @slow: real lua subprocess per test — legitimate subprocess integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hcat2-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 8000 });
describe("sh pack extensions (RF-62)", () => {
    it("RF-62: retry succeeds after transient failures; run_batch collects per-item results and errors", async () => {
        const r = await run(`local attempts = 0\n` +
            `local v, err = sh.retry(function() attempts = attempts + 1 if attempts < 3 then return nil, 'boom' end return 'ok', nil end, { attempts = 5 })\n` +
            `local batch = sh.run_batch({ 1, 2, 3 }, function(x) if x == 2 then return nil, 'no2' end return x * 10, nil end)\n` +
            `return tostring(v == 'ok'), tostring(attempts == 3), tostring(batch.ok[1] == 10 and batch.ok[3] == 30), tostring(#batch.errors == 1)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true"]);
    });
    it("RF-62: rate_limit token bucket lets burst pass then blocks", async () => {
        const r = await run(`local r1 = sh.rate_limit(3, 1)\n` +
            `local r2 = sh.rate_limit(3, 1)\n` +
            `local r3 = sh.rate_limit(3, 1)\n` +
            `local r4 = sh.rate_limit(3, 1)\n` +
            `return tostring(r1 == true), tostring(r2 == true), tostring(r3 == true), tostring(r4 == nil)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true"]);
    });
});
describe("state pack extensions (RF-63)", () => {
    it("RF-63: memofy caches; lru evicts the least recent entry past capacity", async () => {
        const r = await run(`local calls = 0\n` +
            `local m = state.memofy('m1', function() calls = calls + 1 return 42 end)\n` +
            `local a = m()\n` +
            `local b = m()\n` +
            `local c = state.lru(2)\n` +
            `c:set('x', 1); c:set('y', 2); c:set('z', 3)\n` +
            `return tostring(a == 42 and b == 42 and calls == 1), tostring(c:get('x') == nil and c:get('z') == 3)`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-63: dump_diff lists changes; gc_pre_dump removes non-serializable keys; event_stream_day counts today", async () => {
        const r = await run(`local diff = state.dump_diff({ a = 1, b = 2 }, { a = 1, b = 3 })\n` +
            `AGENT_STATE.badfn = function() end\n` +
            `state.gc_pre_dump()\n` +
            `local day = state.event_stream_day()\n` +
            `return tostring(#diff == 1 and diff[1].key == 'b'), tostring(AGENT_STATE.badfn == nil), tostring(type(day) == 'number')`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true"]);
    });
});
describe("sys/bench/assertion packs (RF-64)", () => {
    it("RF-64: lockfile creates and removes a lock; loadavg/uptime read proc; disk_usage spawns df", async () => {
        const r = await run(`local l1 = sys.lockfile('test-1')\n` +
            `local l2 = sys.lockfile('test-1')\n` +
            `sys.unlockfile('test-1')\n` +
            `local la = sys.loadavg()\n` +
            `local up = sys.uptime()\n` +
            `local du = sys.disk_usage('.')\n` +
            `return tostring(l1 == true and l2 == nil), tostring(type(la) == 'table' and #la == 3), tostring(type(up) == 'number'), tostring(type(du) == 'table' and du.total > 0)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true"]);
    });
    it("RF-64: bench.median measures fn in ms; assertion deep_equal/approx/throws", async () => {
        const r = await run(`local med = bench.median(function() local x = 0 for i = 1, 100 do x = x + i end return x end, 3)\n` +
            `local d1 = assertion.deep_equal({ a = { b = 1 } }, { a = { b = 1 } })\n` +
            `local ap = assertion.approx(1.0001, 1.0, 0.01)\n` +
            `local th = assertion.throws(function() error('nope') end, 'nope')\n` +
            `return tostring(med > 0), tostring(d1), tostring(ap), tostring(th)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true"]);
    });
});
describe("web pack extensions (RF-65)", () => {
    it("RF-65: url_parse splits scheme/host/path/query; rss_lite parses feed items from fixture XML", async () => {
        const r = await run(`local u = web.url_parse('https://example.com/a/b?x=1&y=2')\n` +
            `local xml = '<rss><channel><item><title>T1</title><link>https://e/1</link></item><item><title>T2</title><link>https://e/2</link></item></channel></rss>'\n` +
            `local items = web.rss_lite(xml)\n` +
            `return tostring(u.scheme == 'https' and u.host == 'example.com' and u.path == '/a/b'), tostring(#items == 2 and items[1].title == 'T1')`);
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-65: politeness_delay enforces a minimum gap between probes", async () => {
        const r = await run(`web.politeness_delay(80)\n` +
            `local d1 = web.politeness_delay(80) -- no gap yet -> must wait\n` +
            `return tostring(d1 == true)`);
        expect(r.ok && r.returns).toEqual(["true"]);
    });
});
