// RF-JSH-07..RF-JSH-10, RNF-JSH-03/04/05: zero-dependency core packs of the JSREPL.
// All assertions run against the REAL bridge (src/js/bridge.mjs) — no mocks.
import { describe, expect, it } from "vitest";
import { withBridge } from "../helpers/js-bridge-harness";
const NL = String.fromCharCode(10);
/** Runs one turn and parses its JSON payload (undefined when the turn errored). */
async function turn(code) {
    return withBridge(async (b) => {
        const r = await b.send(code);
        let value;
        try {
            value = JSON.parse(r.payload);
        }
        catch {
            value = undefined;
        }
        return { kind: r.kind, value, payload: r.payload };
    });
}
/** Joins turn lines without a literal backslash-n in the test source. */
function lines(...xs) { return xs.join(NL); }
describe("RF-JSH-07: sys + proc packs", () => {
    it("RF-JSH-07.1: sys.platform/hostname/versions report the live runtime", async () => {
        const r = await turn("JSON.stringify([helpers.sys.platform(), helpers.sys.versions().node === process.versions.node, typeof helpers.sys.hostname(), helpers.sys.cpus().count > 0])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["linux", true, "string", true]);
    });
    it("RF-JSH-07.2: sys.mem and sys.loadavg return numeric snapshots", async () => {
        const r = await turn("const m = helpers.sys.mem(); JSON.stringify([m.total_mb > 0, m.free_mb >= 0, Array.isArray(helpers.sys.loadavg()), helpers.sys.loadavg().length])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true, true, 3]);
    });
    it("RF-JSH-07.3: sys.env returns a tuple and never leaks a secret into AGENT_STATE", async () => {
        const r = await turn(lines("process.env.JS_HELPERS_PROBE_TOKEN = ChrX;", "const [hit, hitErr] = helpers.sys.env(ChrY);", "const [miss, missErr] = helpers.sys.env(ChrZ);", "JSON.stringify([hit === ChrX, hitErr, miss, typeof missErr, JSON.stringify(AGENT_STATE).includes(ChrX)])").split("ChrX").join("'probe-value-9f3'").split("ChrY").join("'JS_HELPERS_PROBE_TOKEN'").split("ChrZ").join("'JS_HELPERS_DEFINITELY_ABSENT'"));
        expect(r.kind).toBe("OK");
        const [hit, hitErr, miss, errKind, leaked] = r.value;
        expect(hit).toBe(true);
        expect(hitErr).toBeNull();
        expect(miss).toBeNull();
        expect(errKind).toBe("string");
        expect(leaked).toBe(false);
    });
    it("RF-JSH-07.4: proc.which resolves a real binary and returns null for a missing one", async () => {
        const r = await turn("JSON.stringify([/node$/.test(String(helpers.proc.which('node'))), helpers.proc.which('definitely-not-a-binary-xyz')])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, null]);
    });
    it("RF-JSH-07.5: proc.list returns parsed processes bounded by a limit", async () => {
        const r = await turn("const l = helpers.proc.list({ limit: 5 }); JSON.stringify([Array.isArray(l), l.length <= 5, typeof l[0].pid, typeof l[0].command])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true, "number", "string"]);
    });
    it("RF-JSH-07.6: proc.kill refuses to act without confirm=true (AGENTS.md restriction 10)", async () => {
        const r = await turn("const [v, e] = helpers.proc.kill({ pid: process.pid, signal: 'SIGTERM' }); JSON.stringify([v, /confirm/.test(String(e))])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([null, true]);
    });
    it("RF-JSH-07.7: proc.alive answers for the current process and for an unlikely pid", async () => {
        const r = await turn("JSON.stringify([helpers.proc.alive(process.pid), helpers.proc.alive(999999)])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, false]);
    });
});
describe("RF-JSH-08: crypto + random packs", () => {
    it("RF-JSH-08.1: digests match the published vectors", async () => {
        const r = await turn("JSON.stringify([helpers.crypto.sha256('abc'), helpers.crypto.md5('abc'), helpers.crypto.sha1('abc').slice(0, 8)])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "900150983cd24fb0d6963f7d28e17f72",
            "a9993e36",
        ]);
    });
    it("RF-JSH-08.2: base64/hex round-trip preserves non-ASCII payloads", async () => {
        const r = await turn("const s = String.fromCharCode(97, 231, 227, 111) + '-' + String.fromCharCode(10003); const b = helpers.crypto.base64_encode(s); const h = helpers.crypto.hex_encode(s); JSON.stringify([helpers.crypto.base64_decode(b) === s, helpers.crypto.hex_decode(h) === s])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true]);
    });
    it("RF-JSH-08.3: hmac and timing_safe_equal follow the contract", async () => {
        const r = await turn("const mac = helpers.crypto.hmac({ algo: 'sha256', key: 'k', text: 'msg' }); JSON.stringify([mac.length, helpers.crypto.timing_safe_equal(mac, mac), helpers.crypto.timing_safe_equal(mac, 'x')])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([64, true, false]);
    });
    it("RF-JSH-08.4: invalid hex input returns an error tuple instead of throwing", async () => {
        const r = await turn("const [v, e] = helpers.crypto.hex_decode('zzz'); JSON.stringify([v, typeof e])");
        expect(r.kind).toBe("OK");
        const [v, eKind] = r.value;
        expect(v).toBeNull();
        expect(eKind).toBe("string");
    });
    it("RF-JSH-08.5: random.int stays inside the closed range and random.uuid is v4", async () => {
        const r = await turn("const xs = Array.from({ length: 200 }, () => helpers.random.int(3, 7)); JSON.stringify([Math.min(...xs) >= 3, Math.max(...xs) <= 7, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(helpers.random.uuid())])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true, true]);
    });
    it("RF-JSH-08.6: a seeded shuffle is reproducible and is a permutation", async () => {
        const r = await turn(lines("helpers.random.seed(42); const a = helpers.random.shuffle({ array: [1,2,3,4,5,6,7,8] });", "helpers.random.seed(42); const b = helpers.random.shuffle({ array: [1,2,3,4,5,6,7,8] });", "JSON.stringify([JSON.stringify(a) === JSON.stringify(b), a.slice().sort((x,y)=>x-y).join(',')])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, "1,2,3,4,5,6,7,8"]);
    });
    it("RF-JSH-08.7: random.sample rejects k > array length with a tuple", async () => {
        const r = await turn("const [v, e] = helpers.random.sample({ array: [1,2], k: 5 }); JSON.stringify([v, typeof e])");
        expect(r.kind).toBe("OK");
        const [v, eKind] = r.value;
        expect(v).toBeNull();
        expect(eKind).toBe("string");
    });
});
describe("RF-JSH-09: log, retry, assertion and bench", () => {
    it("RF-JSH-09.1: log.emit redacts secret-looking keys (RNF-JSH-05)", async () => {
        const r = await turn(lines("const rec = helpers.log.emit({ level: 'info', message: 'probe', meta: { api_token: 'abc123', ok: true } });", "JSON.stringify([rec.level, JSON.stringify(rec).includes('abc123'), rec.meta.api_token])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["info", false, "[redacted]"]);
    });
    it("RF-JSH-09.2: retry.call retries a flaky async function and reports attempts", async () => {
        const r = await turn(lines("let n = 0;", "const out = await helpers.retry.call({ attempts: 3, base_ms: 1, max_ms: 5 }, async () => { n += 1; if (n < 3) throw new Error('flaky'); return 'ok-' + n; });", "JSON.stringify([out.result, out.attempts, n])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["ok-3", 3, 3]);
    });
    it("RF-JSH-09.3: retry.call gives up after the attempt budget and returns the last error", async () => {
        const r = await turn(lines("const out = await helpers.retry.call({ attempts: 2, base_ms: 1, max_ms: 2 }, async () => { throw new Error('always'); });", "JSON.stringify([out.error, out.attempts])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["always", 2]);
    });
    it("RF-JSH-09.4: retry.backoff_delays grows exponentially and never exceeds max_ms", async () => {
        const r = await turn("JSON.stringify(helpers.retry.backoff_delays({ attempts: 5, base_ms: 10, max_ms: 40, jitter: 0 }))");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([10, 20, 40, 40, 40]);
    });
    it("RF-JSH-09.5: assertion primitives pass silently and fail loudly", async () => {
        const r = await turn(lines("const okAll = helpers.assertion.equal(1 + 1, 2) && helpers.assertion.deep_equal({ a: [1] }, { a: [1] }) && helpers.assertion.throws(() => { throw new Error('boom'); }, /boom/);", "let failed = null; try { helpers.assertion.equal(1, 2); } catch (err) { failed = String(err.message); }", "JSON.stringify([okAll, /1 !== 2/.test(String(failed))])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true]);
    });
    it("RF-JSH-09.6: bench.time measures iterations and bench.compare picks the faster function", async () => {
        const r = await turn(lines("const t = helpers.bench.time({ iters: 50 }, () => { let s = 0; for (let i = 0; i < 100; i += 1) s += i; return s; });", "const c = helpers.bench.compare({ iters: 30 }, () => 1 + 1, () => { let s = 0; for (let i = 0; i < 500; i += 1) s += i; return s; });", "JSON.stringify([t.iters, t.total_ms >= 0, typeof t.ops_per_sec, c.faster])"));
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([50, true, "number", "a"]);
    });
});
describe("RF-JSH-10: shell, math and csv packs", () => {
    it("RF-JSH-10.1: shell.run with argv (no shell) returns code/stdout/stderr", async () => {
        const r = await turn("JSON.stringify(helpers.shell.run({ command: 'node', args: ['-e', 'process.stdout.write(String.fromCharCode(104, 105))'] }))");
        expect(r.kind).toBe("OK");
        expect(r.value).toMatchObject({ code: 0, stdout: "hi", stderr: "" });
    });
    it("RF-JSH-10.2: shell.run reports a non-zero exit without throwing", async () => {
        const r = await turn("const o = helpers.shell.run({ command: 'node', args: ['-e', 'process.exit(3)'] }); JSON.stringify([o.code, o.stdout])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([3, ""]);
    });
    it("RF-JSH-10.3: shell.run honors timeout_ms and flags the timeout (RNF-JSH-04)", async () => {
        const r = await turn("const o = helpers.shell.run({ command: 'node', args: ['-e', 'setTimeout(() => {}, 5000)'], timeout_ms: 400 }); JSON.stringify([o.timed_out, o.code])");
        expect(r.kind).toBe("OK");
        const [timedOut] = r.value;
        expect(timedOut).toBe(true);
    });
    it("RF-JSH-10.4: math pack computes statistics on a known sample", async () => {
        const r = await turn("JSON.stringify([helpers.math.sum([1,2,3]), helpers.math.mean([1,2,3,4]), helpers.math.median([1,3,2]), helpers.math.percentile({ array: [1,2,3,4], p: 50 }), helpers.math.stdev([2,4,4,4,5,5,7,9])])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([6, 2.5, 2, 2.5, 2.14]);
    });
    it("RF-JSH-10.5: math helpers reject empty arrays with tuples, not throws", async () => {
        const r = await turn("const [v, e] = helpers.math.mean([]); JSON.stringify([v, typeof e])");
        expect(r.kind).toBe("OK");
        const [v, eKind] = r.value;
        expect(v).toBeNull();
        expect(eKind).toBe("string");
    });
    it("RF-JSH-10.6: csv.parse handles quoted delimiters, escaped quotes and CRLF", async () => {
        const r = await turn("const CRLF = String.fromCharCode(13) + String.fromCharCode(10); const Q = String.fromCharCode(34); const text = 'a,' + Q + 'b,1' + Q + CRLF + 'c,' + Q + 'say ' + Q + Q + 'hi' + Q + Q + Q + CRLF; JSON.stringify(helpers.csv.parse({ text }))");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([["a", "b,1"], ["c", 'say "hi"']]);
    });
    it("RF-JSH-10.7: csv.encode round-trips through csv.parse", async () => {
        const r = await turn("const Q = String.fromCharCode(34); const rows = [['x', 'a,b'], ['y', 'q' + Q + 'z']]; const text = helpers.csv.encode({ rows }); JSON.stringify([text.includes(Q + 'a,b' + Q), JSON.stringify(helpers.csv.parse({ text }))])");
        expect(r.kind).toBe("OK");
        const [quoted, parsedJson] = r.value;
        expect(quoted).toBe(true);
        expect(JSON.parse(parsedJson)).toEqual([["x", "a,b"], ["y", 'q"z']]);
    });
});
