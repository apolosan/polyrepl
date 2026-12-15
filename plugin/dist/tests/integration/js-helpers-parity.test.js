// RF-JSH-18: parity packs mirrored from the Python helper catalog
// (llm, stats, data, ast_engine, schedule, psutil, resource_limit, traceback_format)
// plus the Python `dates` surface (iso_to_unix/unix_to_iso/today/shift/relativedelta).
import { describe, expect, it } from "vitest";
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
describe("RF-JSH-18a: llm pack (token budgeting)", () => {
    it("RF-JSH-18.1: estimate_tokens uses the 4-chars-per-token heuristic", async () => {
        const r = await turn("JSON.stringify([helpers.llm.estimate_tokens(String.fromCharCode(97).repeat(40)), helpers.llm.estimate_tokens(\"\")])");
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([10, 1]);
    });
    it("RF-JSH-18.2: chunk splits on word boundaries within the token budget", async () => {
        const code = "const text = Array.from({ length: 40 }, (_, i) => \"w\" + i).join(\" \"); const chunks = helpers.llm.chunk({ text, max_tokens: 10 }); JSON.stringify([chunks.length > 1, chunks.every((c) => helpers.llm.estimate_tokens(c) <= 11), chunks.join(\" \") === text])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([true, true, true]);
    });
    it("RF-JSH-18.3: pack keeps sections that fit and truncate shortens within budget", async () => {
        const code = "const sections = [{ name: \"a\", text: \"x\".repeat(40) }, { name: \"b\", text: \"y\".repeat(400) }]; const packed = helpers.llm.pack({ sections, max_tokens: 20 }); const short = helpers.llm.truncate({ text: \"z\".repeat(400), max_tokens: 5 }); JSON.stringify([packed.kept, packed.dropped, helpers.llm.estimate_tokens(short) <= 6])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [kept, dropped, bounded] = r.value;
        expect(kept).toEqual(["a"]);
        expect(dropped).toEqual(["b"]);
        expect(bounded).toBe(true);
    });
    it("RF-JSH-18.4: head_tail_summary returns first and last n words", async () => {
        const code = "const s = helpers.llm.head_tail_summary({ text: \"one two three four five\", n: 2 }); JSON.stringify([s.head, s.tail])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual(["one two", "four five"]);
    });
});
describe("RF-JSH-18b: stats pack", () => {
    it("RF-JSH-18.5: summary/zscore/normalize/quantile on a known sample", async () => {
        const code = "const xs = [2, 4, 4, 4, 5, 5, 7, 9]; const s = helpers.stats.summary(xs); JSON.stringify([s.count, s.mean, s.median, s.min, s.max, s.sum, helpers.stats.zscore(xs)[0] < 0, helpers.stats.normalize([0, 5, 10])[1], helpers.stats.quantile({ xs, q: 0.5 })])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([8, 5, 4.5, 2, 9, 40, true, 0.5, 4.5]);
    });
    it("RF-JSH-18.6: histogram bins and correl detect a perfect positive relation", async () => {
        const code = "const h = helpers.stats.histogram({ xs: [1, 2, 3, 4], bins: 2 }); JSON.stringify([h.length, h.reduce((a, b) => a + b.count, 0), helpers.stats.correl({ xs: [1, 2, 3], ys: [2, 4, 6] })])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([2, 4, 1]);
    });
});
describe("RF-JSH-18c: data pack (row operations)", () => {
    it("RF-JSH-18.7: group_by/count_by/unique/where/select/sort_by/head/tail", async () => {
        const code = [
            "const rows = [ { t: \"a\", v: 1 }, { t: \"b\", v: 2 }, { t: \"a\", v: 3 } ];",
            "const grouped = helpers.data.group_by({ rows, key: \"t\" });",
            "const counted = helpers.data.count_by({ rows, key: \"t\" });",
            "const uniq = helpers.data.unique({ rows, key: \"t\" });",
            "const where = helpers.data.where({ rows, column: \"v\", op: \">=\", value: 2 });",
            "const sel = helpers.data.select({ rows, cols: [\"v\"] });",
            "const sorted = helpers.data.sort_by({ rows, key: \"v\", reverse: true });",
            "JSON.stringify([grouped.a.length, counted.a, uniq.length, where.length, Object.keys(sel[0]), sorted[0].v, helpers.data.head({ rows, n: 2 }).length, helpers.data.tail({ rows, n: 1 })[0].t])",
        ].join("\n");
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([2, 2, 2, 2, ["v"], 3, 2, "a"]);
    });
});
describe("RF-JSH-18d: ast_engine pack (JS syntax surface)", () => {
    it("RF-JSH-18.8: validate_syntax accepts valid code and reports the error otherwise", async () => {
        const code = "const ok = helpers.ast_engine.validate_syntax({ code: \"const a = 1; a + 1\" }); const bad = helpers.ast_engine.validate_syntax({ code: \"const = ;\" }); JSON.stringify([ok[0], ok[1], bad[0], typeof bad[1]])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [okFlag, okErr, badFlag, errKind] = r.value;
        expect(okFlag).toBe(true);
        expect(okErr).toBeNull();
        expect(badFlag).toBe(false);
        expect(errKind).toBe("string");
    });
    it("RF-JSH-18.9: find_dangerous_calls flags eval/Function/child_process usage", async () => {
        const code = "JSON.stringify([helpers.ast_engine.find_dangerous_calls({ code: \"eval('1')\" }), helpers.ast_engine.find_dangerous_calls({ code: \"const x = 1\" }), helpers.ast_engine.last_statement({ code: \"const a = 1; a + 2\" })])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [hits, clean, last] = r.value;
        expect(hits).toContain("eval");
        expect(clean).toEqual([]);
        expect(last).toBe("a + 2");
    });
});
describe("RF-JSH-18e: schedule pack (in-process job registry)", () => {
    it("RF-JSH-18.10: every/run_pending/cancel/clear follow the due-time contract", async () => {
        const code = [
            "helpers.schedule.clear();",
            "const soon = helpers.schedule.every({ seconds: 0, name: \"soon\" });",
            "const later = helpers.schedule.every({ seconds: 600, name: \"later\" });",
            "const firstRun = helpers.schedule.run_pending();",
            "const secondRun = helpers.schedule.run_pending();",
            "const cancelled = helpers.schedule.cancel({ id: later });",
            "JSON.stringify([firstRun, secondRun, cancelled, helpers.schedule.list().length, helpers.schedule.list()[0].runs >= 2])",
        ].join("\n");
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [first, second, cancelled, remaining, ranTwice] = r.value;
        expect(first).toBe(1);
        expect(second).toBe(1);
        expect(cancelled).toBe(true);
        expect(remaining).toBe(1);
        expect(ranTwice).toBe(true);
    });
});
describe("RF-JSH-18f: psutil and resource_limit packs", () => {
    it("RF-JSH-18.11: cpu_count/virtual_memory/disk_usage report live numbers", async () => {
        const code = "const vm = helpers.psutil.virtual_memory(); const du = helpers.psutil.disk_usage({ path: \"/\" }); JSON.stringify([helpers.psutil.cpu_count(), helpers.psutil.cpu_count({ logical: false }) >= 1, vm.total > 0, vm.percent >= 0 && vm.percent <= 100, du.total > 0, du.free > 0])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [cpus, physical, total, percent, diskTotal, diskFree] = r.value;
        expect(cpus).toBeGreaterThan(0);
        expect(physical).toBe(true);
        expect(total).toBe(true);
        expect(percent).toBe(true);
        expect(diskTotal).toBe(true);
        expect(diskFree).toBe(true);
    });
    it("RF-JSH-18.12: list_processes is bounded and kill_process needs confirm", async () => {
        const code = "const list = helpers.psutil.list_processes({ limit: 4 }); const kill = helpers.psutil.kill_process({ pid: process.pid }); JSON.stringify([list.length <= 4, typeof list[0].pid, kill[0], /confirm/.test(String(kill[1]))])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([true, "number", null, true]);
    });
    it("RF-JSH-18.13: resource_limit reads /proc limits and documents setrefusal", async () => {
        const code = "const mem = helpers.resource_limit.get_memory_limit(); const cpu = helpers.resource_limit.get_cpu_limit(); const set = helpers.resource_limit.set_memory_limit_mb({ mb: 512 }); JSON.stringify([mem === null || mem > 0, cpu === null || cpu > 0, set[0], typeof set[1]])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [mem, cpu, setVal, errKind] = r.value;
        expect(mem).toBe(true);
        expect(cpu).toBe(true);
        expect(setVal).toBeNull();
        expect(errKind).toBe("string");
    });
});
describe("RF-JSH-18g: traceback_format and dates parity", () => {
    it("RF-JSH-18.14: format_exception and frames render a JS Error cleanly", async () => {
        const code = "const err = new Error(\"boom\"); const text = helpers.traceback_format.format_exception({ error: err }); const fr = helpers.traceback_format.frames({ error: err }); JSON.stringify([text.includes(\"boom\"), Array.isArray(fr), text.length > 10])";
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        expect(r.value).toEqual([true, true, true]);
    });
    it("RF-JSH-18.15: dates iso_to_unix/unix_to_iso/today/shift/relativedelta", async () => {
        const code = [
            "const unix = helpers.dates.iso_to_unix({ s: \"2026-10-06T00:00:00Z\" });",
            "const back = helpers.dates.unix_to_iso({ t: unix });",
            "const shifted = helpers.dates.shift({ s: \"2026-10-06T00:00:00Z\", days: 1, hours: 2 });",
            "const delta = helpers.dates.relativedelta({ a: \"2026-10-06T00:00:00Z\", b: \"2026-10-07T02:30:00Z\" });",
            "JSON.stringify([unix, back, shifted, delta.days, delta.hours, delta.minutes, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(helpers.dates.today())])",
        ].join("\n");
        const r = await turn(code);
        expect(r.kind, r.payload).toBe("OK");
        const [unix, back, shifted, days, hours, minutes, todayOk] = r.value;
        expect(unix).toBe(1791244800);
        expect(back).toBe("2026-10-06T00:00:00.000Z");
        expect(shifted).toBe("2026-10-07T02:00:00.000Z");
        expect(days).toBe(1);
        expect(hours).toBe(2);
        expect(minutes).toBe(30);
        expect(todayOk).toBe(true);
    });
});
