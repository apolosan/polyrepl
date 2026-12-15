// RF-JSH-15: watch, df, arrow, duck, pdf, pi and rlm_pack.
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withBridge } from "../helpers/js-bridge-harness";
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
describe("RF-JSH-15a: watch pack", () => {
    it("RF-JSH-15.1: watch.snapshot/diff detect a modified file", async () => {
        const code = [
            "const fs = require(String.fromCharCode(110, 111, 100, 101, 58, 102, 115));",
            "const dir = helpers.sys.tmpdir() + String.fromCharCode(47) + \"jsrepl-watch-\" + Date.now();",
            "fs.mkdirSync(dir, { recursive: true });",
            "const p = dir + String.fromCharCode(47) + \"a.txt\";",
            "fs.writeFileSync(p, String.fromCharCode(111, 110, 101), \"utf8\");",
            "const before = helpers.watch.snapshot([p]);",
            "fs.writeFileSync(p, String.fromCharCode(116, 119, 111), \"utf8\");",
            "const after = helpers.watch.snapshot([p]);",
            "const d = helpers.watch.diff({ before, after });",
            "JSON.stringify([d.changed.length, d.added.length, d.removed.length, typeof before[p].hash])",
        ].join(String.fromCharCode(10));
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([1, 0, 0, "string"]);
    });
    it("RF-JSH-15.2: watch.wait_for succeeds for an existing path and times out otherwise", async () => {
        const code = "const a = await helpers.watch.wait_for({ path: helpers.learn.dir(), timeout_ms: 500 }); const b = await helpers.watch.wait_for({ path: String.fromCharCode(47) + \"tmp\" + String.fromCharCode(47) + \"jsrepl-absent-xyz\", timeout_ms: 300 }); JSON.stringify([a.ok, b.ok, b.timed_out])";
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, false, true]);
    });
});
describe("RF-JSH-15b: df, arrow, duck", () => {
    it("RF-JSH-15.3: df.filter/groupby_agg/sort operate on object rows", async () => {
        const code = [
            "const rows = [ { team: String.fromCharCode(97), pts: 3 }, { team: String.fromCharCode(98), pts: 5 }, { team: String.fromCharCode(97), pts: 7 } ];",
            "const big = helpers.df.filter({ rows, column: \"pts\", op: \">=\", value: 5 });",
            "const grouped = helpers.df.groupby_agg({ rows, by: \"team\", agg: { pts: \"sum\" } });",
            "const sorted = helpers.df.sort({ rows, by: \"pts\", desc: true });",
            "JSON.stringify([big.length, grouped.map((g) => g.team + String.fromCharCode(58) + g.pts_sum).sort(), sorted[0].pts])",
        ].join(String.fromCharCode(10));
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([2, ["a:10", "b:5"], 7]);
    });
    it("RF-JSH-15.4: df.describe summarises a numeric column", async () => {
        const r = await turn("const d = helpers.df.describe([{ a: 1 }, { a: 3 }]); JSON.stringify([d.a.count, d.a.mean, d.a.min, d.a.max])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([2, 2, 1, 3]);
    });
    it("RF-JSH-15.5: arrow converts rows to columns and back", async () => {
        const r = await turn("const t = helpers.arrow.from_objects([{ a: 1, b: 2 }, { a: 3, b: 4 }]); const back = helpers.arrow.to_objects(t); JSON.stringify([t.columns, t.a, back.length, back[1].b])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([["a", "b"], [1, 3], 2, 4]);
    });
    it("RF-JSH-15.6: duck.query runs SQL over in-memory tables", async () => {
        const code = [
            "const rows = [ { team: String.fromCharCode(97), pts: 3 }, { team: String.fromCharCode(98), pts: 5 }, { team: String.fromCharCode(97), pts: 7 } ];",
            "const out = helpers.duck.query({ tables: { t: rows }, sql: \"select team, sum(pts) as total from t group by team order by team\" });",
            "JSON.stringify([out.ok, out.rows.length, out.rows[0].total, out.error])",
        ].join(String.fromCharCode(10));
        const r = await turn(code);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, 2, 10, null]);
    });
    it("RF-JSH-15.7: duck.query reports SQL errors without throwing", async () => {
        const r = await turn("const out = helpers.duck.query({ tables: {}, sql: \"select * from missing_table\" }); JSON.stringify([out.ok, typeof out.error])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([false, "string"]);
    });
});
describe("RF-JSH-15c: pdf pack", () => {
    it("RF-JSH-15.8: pdf.text extracts text from an uncompressed content stream", async () => {
        const dir = mkdtempSync(join(tmpdir(), "jsrepl-pdf-"));
        const file = join(dir, "probe.pdf");
        const body = [
            "%PDF-1.4",
            "1 0 obj << /Type /Pages /Kids [2 0 R] /Count 1 >> endobj",
            "2 0 obj << /Type /Page /Parent 1 0 R /Contents 3 0 R >> endobj",
            "3 0 obj << /Length 44 >>",
            "stream",
            "BT /F1 12 Tf 72 720 Td (Hello PDF Probe) Tj ET",
            "endstream",
            "endobj",
            "trailer << /Root 1 0 R >>",
            "%%EOF",
            "",
        ].join(String.fromCharCode(10));
        writeFileSync(file, body, "utf8");
        try {
            const r = await turn("const out = helpers.pdf.text({ path: " + JSON.stringify(file) + " }); JSON.stringify([out.page_count, out.text.includes(String.fromCharCode(72, 101, 108, 108, 111))])");
            expect(r.kind).toBe("OK");
            expect(r.value).toEqual([1, true]);
        }
        finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
describe("RF-JSH-15d: pi and rlm_pack", () => {
    it("RF-JSH-15.9: pi.packs reports at least 30 packs with helper counts", async () => {
        const r = await turn("const p = helpers.pi.packs(); JSON.stringify([p.length >= 30, p.every((x) => x.helpers > 0), typeof helpers.pi.info().node])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([true, true, "string"]);
    });
    it("RF-JSH-15.10: the RLM entry points are exposed and documented in the catalog", async () => {
        // Superseded by RF-JSH-17: the bridge now owns llm_query/rlm_query, so the
        // contract asserted here is the exposed surface, not the old refusal tuple.
        const r = await turn("JSON.stringify([typeof helpers.rlm_pack.llm_query, typeof helpers.rlm_pack.rlm_query, typeof helpers.rlm_pack.attach, helpers.pi.help(\"rlm_pack.llm_query\").includes(\"prompt\")])");
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual(["function", "function", "function", true]);
    });
});
