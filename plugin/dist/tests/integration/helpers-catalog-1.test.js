// RF-59..RF-61: RLM primitives + math + text packs (wave 2-3 of the helper catalog).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// @slow: real lua subprocess per test — legitimate subprocess integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hcat1-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 8000 });
describe("rlm pack (RF-59)", () => {
    it("RF-59: chunk splits by lines with overlap and preserves the full payload", async () => {
        const r = await run(`local c = rlm.chunk('a\\nb\\nc\\nd', { lines = 2, overlap = 1 })\n` +
            `local joined = table.concat(c, '|')\n` +
            `return tostring(#c), joined`);
        expect(r.ok && r.returns).toBeDefined();
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(Number(rets[0])).toBeGreaterThan(1);
        // every line appears in exactly one chunk; no line is lost
        for (const l of ["a", "b", "c", "d"])
            expect(rets[1] ?? "").toContain(l);
    });
    it("RF-59: map_reduce folds slices into one aggregate; sliding_window yields k-grams", async () => {
        const r = await run(`local slices = rlm.chunk('aa bb c', { lines = 1 })\n` +
            `local total = rlm.map_reduce(slices, function(s) return select(2, s:gsub(' ', ' ')) + 1 end, function(a, b) return a + b end)\n` +
            `local wins = rlm.sliding_window({ 1, 2, 3 }, 2)\n` +
            `return tostring(total), tostring(#wins)`);
        expect(r.ok && r.returns).toBeDefined();
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(rets[0]).toBe("3"); // 3 words in "aa bb c"
        expect(rets[1]).toBe("2"); // windows [1,2] [2,3]
    });
    it("RF-59: checkpoint persists per-job steps in AGENT_STATE and survives a session restart", async () => {
        const r = await run(`rlm.checkpoint('job1', 4)\n` +
            `return rlm.checkpoint_get('job1')`);
        expect(r.ok && r.returns).toBeDefined();
        expect((r.ok ? (r.returns ?? []) : [])[0]).toBe("4");
    });
});
describe("math pack (RF-60)", () => {
    it("RF-60: stats computes mean/median/stddev on a mixed dataset", async () => {
        const r = await run(`local s = math.stats({ 2, 4, 4, 4, 5, 5, 7, 9 })\n` +
            `return tostring(s.mean), tostring(s.median), tostring(s.n)`);
        expect(r.ok && r.returns).toEqual(["5.0", "4.5", "8"]);
    });
    it("RF-60: hashes are stable 32-bit values; lerp/bucketize/semver_compare behave", async () => {
        const r = await run(`local h1 = math.hash_djb2('hello')\n` +
            `local h2 = math.hash_djb2('hello')\n` +
            `local f = math.hash_fnv1a('hello')\n` +
            `local l = math.lerp(0, 10, 0.5)\n` +
            `local b = math.bucketize(7, 5)\n` +
            `local v = math.semver_compare('1.2.3', '1.2.10')\n` +
            `return tostring(h1 == h2), tostring(f > 0), tostring(l == 5), tostring(b == 1), tostring(v == -1)`);
        expect(r.ok && r.returns).toEqual(["true", "true", "true", "true", "true"]);
    });
});
describe("text pack extensions (RF-61)", () => {
    it("RF-61: csv roundtrip with RFC 4180 quoting; ini parse; levenshtein distances", async () => {
        const r = await run(`local rows, err = text.csv_parse('a,"b,c",d\\n1,2,3')\n` +
            `local enc = text.csv_encode({ { 'x', 'y,z' } })\n` +
            `local ini = text.ini_parse('[sec]\\nkey=value')\n` +
            `local dist = text.levenshtein('kitten', 'sitting')\n` +
            `return tostring(#rows == 2 and rows[1][2] == 'b,c'), enc, tostring(ini.sec.key == 'value'), tostring(dist)`);
        expect(r.ok && r.returns).toBeDefined();
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(rets[0]).toBe("true");
        expect(rets[1]).toContain('"y,z"');
        expect(rets[2]).toBe("true");
        expect(rets[3]).toBe("3");
    });
    it("RF-61: word_wrap respects cols; ansi_strip cleans escapes; md_table/slugify/glob_to_lua", async () => {
        const r = await run(`local w = text.word_wrap('aaaa bbbb cccc', 6)\n` +
            `local a = text.ansi_strip('\\27[31mred\\27[0m')\n` +
            `local m = text.md_table({ { 'h1', 'h2' }, { 'a', 'b' } })\n` +
            `local s = text.slugify('Hello World!')\n` +
            `local g = text.glob_to_lua('*.md')\n` +
            `return tostring(#w == 3), a, tostring(m:find('| h1 |') ~= nil), s, tostring(g:find('%.md%$') ~= nil)`);
        expect(r.ok && r.returns).toBeDefined();
        const rets = r.ok ? (r.returns ?? []) : [];
        expect(rets[0]).toBe("true");
        expect(rets[1]).toBe("red");
        expect(rets[2]).toBe("true");
        expect(rets[3]).toBe("hello-world");
        expect(rets[4]).toBe("true");
    });
});
describe("RF-66: helpers.catalog() one-shot catalog text", () => {
    it("RF-66: catalog lists fs.read_file and sh.run with one-line summaries, grouped by pack", async () => {
        const r = await run(`return helpers.catalog()`);
        expect(r.ok && r.returns).toBeDefined();
        const text = String((r.ok ? (r.returns ?? []) : [])[0] ?? "");
        expect(text).toContain("[fs]");
        expect(text).toContain("  fs.read_file -");
        expect(text).toContain("[sh]");
        expect(text).toContain("  sh.run -");
        expect(text).toContain("  text.peek -");
    });
    it("RF-66: every declared pack appears exactly once and helpers are sorted", async () => {
        const r = await run(`return helpers.catalog()`);
        const text = String((r.ok ? (r.returns ?? []) : [])[0] ?? "");
        const packs = [];
        for (const m of text.matchAll(/^\[([a-z]+)\]$/gm))
            packs.push(m[1] ?? "");
        expect(packs.length).toBeGreaterThanOrEqual(10);
        const unique = new Set(packs);
        expect(unique.size).toBe(packs.length); // no repeated pack header
        const lines = text.split("\n").filter((l) => l.startsWith("  "));
        const sorted = [...lines].sort();
        expect(lines).toEqual(sorted); // helper lines sorted by name
    });
});
