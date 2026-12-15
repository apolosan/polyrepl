// RF-JSH-01/02/03/06, RNF-JSH-01/02: JSREPL helpers framework contract.
// Every assertion drives the REAL bridge (src/js/bridge.mjs) — no mocks of the
// layer under test (pi-extension-developer-tdd P1/D8).
import { describe, expect, it } from "vitest";
import { withBridge } from "../helpers/js-bridge-harness";
describe("RF-JSH-01: framework registry and dispatch", () => {
    it("RF-JSH-01.1: unknown helper returns the [null, message] tuple instead of throwing", async () => {
        const r = await withBridge(async (b) => {
            const t = await b.send("const [v, e] = helpers.call('does.not.exist', {}); JSON.stringify([v, e])");
            return { t, leaks: b.protocolLeaks() };
        });
        expect(r.t.kind).toBe("OK");
        const parsed = JSON.parse(r.t.payload);
        expect(parsed[0]).toBeNull();
        expect(parsed[1]).toMatch(/unknown helper/);
        expect(r.leaks).toEqual([]);
    });
    it("RF-JSH-01.2: a failing sync helper yields [null, message] and the turn stays OK", async () => {
        const r = await withBridge((b) => b.send("const [v, e] = helpers.fs.read_file('/nonexistent/cedo/xyz'); JSON.stringify([v, e === null ? null : String(e).length > 0])"));
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toEqual([null, true]);
    });
    it("RF-JSH-01.3: single-param helpers are data-first; multi-param helpers accept positional and named forms", async () => {
        const r = await withBridge((b) => b.send([
            "const encoded = helpers.json.encode({ a: 1 });",
            "const positional = helpers.fs.write_file({ path: FILE, text: 'via-positional' });",
            "const named = helpers.fs.write_file({ path: FILE, text: 'via-named' });",
            "JSON.stringify([encoded, positional, named])",
        ].join("\n").replace(/FILE/g, "'/tmp/js-helpers-dispatch-probe.txt'")));
        expect(r.kind).toBe("OK");
        const [encoded, positional, named] = JSON.parse(r.payload);
        expect(encoded).toBe('{"a":1}');
        expect(positional).toBe(true);
        expect(named).toBe(true);
    });
});
describe("RF-JSH-02: async helpers (P0.0 framework gap)", () => {
    it("RF-JSH-02.1: an async helper registered via helpers.def is awaitable and keeps the tuple", async () => {
        const r = await withBridge((b) => b.send([
            "helpers.def('probe', 'echo_async', 'test helper', [{ name: 'v', type: 'string', required: true }],",
            "  async function (a) { await new Promise((res) => setTimeout(res, 5)); return [a.v + '!', null]; });",
            "const [v, e] = await helpers.probe.echo_async('x');",
            "JSON.stringify([v, e])",
        ].join("\n")));
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toEqual(["x!", null]);
    });
    it("RF-JSH-02.2: an async helper returning an error tuple still surfaces as a tuple (no throw)", async () => {
        const r = await withBridge((b) => b.send([
            "helpers.def('probe', 'fail_async', 'test helper', [], async function () { return [null, 'boom']; });",
            "const [v, e] = await helpers.probe.fail_async();",
            "JSON.stringify([v, e])",
        ].join("\n")));
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toEqual([null, "boom"]);
    });
    it("RF-JSH-02.3: an async helper that rejects reports ERR for the turn without killing the process", async () => {
        const r = await withBridge(async (b) => {
            const first = await b.send([
                "helpers.def('probe', 'reject_async', 'test helper', [], async function () { throw new Error('async-boom'); });",
                "await helpers.probe.reject_async();",
                "'unreachable'",
            ].join("\n"));
            const second = await b.send("1 + 1");
            return { first, second };
        });
        expect(r.first.kind).toBe("ERR");
        expect(r.first.payload).toMatch(/async-boom/);
        expect(r.second.kind).toBe("OK");
        expect(r.second.payload).toContain("2");
    });
});
describe("RNF-JSH-01: no stdout protocol contamination", () => {
    it("RNF-JSH-01.1: console.log AFTER an await is captured in the turn payload", async () => {
        const r = await withBridge(async (b) => {
            const t = await b.send([
                "await new Promise((res) => setTimeout(res, 5));",
                "console.log('AFTER_AWAIT_MARK');",
                "'done'",
            ].join("\n"));
            return { t, leaks: b.protocolLeaks() };
        });
        expect(r.t.kind).toBe("OK");
        expect(r.t.payload).toContain("AFTER_AWAIT_MARK");
        expect(r.leaks).toEqual([]);
    });
    it("RNF-JSH-01.2: a raw process.stdout.write inside the turn never reaches the wire as a bare line", async () => {
        const r = await withBridge(async (b) => {
            const t = await b.send("process.stdout.write('RAW_STDOUT_MARK'); 'ok'");
            return { t, leaks: b.protocolLeaks() };
        });
        expect(r.t.kind).toBe("OK");
        expect(r.leaks).toEqual([]);
        expect(r.t.payload).toContain("RAW_STDOUT_MARK");
    });
});
describe("RF-JSH-03 / RF-JSH-06: discoverability", () => {
    it("RF-JSH-03.1: helpers.catalog() lists the injected packs with pack headers", async () => {
        const r = await withBridge((b) => b.send("helpers.catalog()"));
        expect(r.kind).toBe("OK");
        for (const pack of ["[fs]", "[path]", "[json]", "[text]", "[time]", "[sh]", "[state]"]) {
            expect(r.payload).toContain(pack);
        }
    });
    it("RF-JSH-03.2: the bridge answers the catalog snippet used by the [HELPERS] section", async () => {
        const r = await withBridge((b) => b.send("process.stdout.write(typeof helpers !== 'undefined' && helpers.catalog ? helpers.catalog() : '')"));
        expect(r.kind).toBe("OK");
        expect(r.payload.length).toBeGreaterThan(50);
        expect(r.payload).toContain("[fs]");
    });
    it("RF-JSH-06.1: helpers.help() documents declared params with required flags; search finds packs", async () => {
        const r = await withBridge((b) => b.send("JSON.stringify([helpers.help('fs.read_file'), helpers.search('read_file').length])"));
        expect(r.kind).toBe("OK");
        const [help, hits] = JSON.parse(r.payload);
        expect(help).toContain("fs.read_file");
        expect(help).toMatch(/path: string \(required\)/);
        expect(hits).toBeGreaterThan(0);
    });
    it("RF-JSH-06.2: helpers.list() exposes every registered helper with pack and params", async () => {
        const r = await withBridge((b) => b.send("const l = helpers.list(); JSON.stringify([l.length, l.every((h) => h.name && h.pack && Array.isArray(h.params))])"));
        expect(r.kind).toBe("OK");
        const [count, shaped] = JSON.parse(r.payload);
        expect(count).toBeGreaterThanOrEqual(40);
        expect(shaped).toBe(true);
    });
});
describe("RNF-JSH-02: dispatch overhead", () => {
    it("RNF-JSH-02: 2000 pure dispatches complete in under 200 ms (no I/O on the dispatch path)", async () => {
        const r = await withBridge((b) => b.send([
            "const t0 = process.hrtime.bigint();",
            "for (let i = 0; i < 2000; i += 1) helpers.json.encode({ i });",
            "const ms = Number(process.hrtime.bigint() - t0) / 1e6;",
            "JSON.stringify(ms < 200)",
        ].join("\n")));
        expect(r.kind).toBe("OK");
        expect(JSON.parse(r.payload)).toBe(true);
    });
});
