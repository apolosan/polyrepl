// RF-97: pyrepl helper expansion — data, stats, validate, dates, llm, pi
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
const ROOT = process.cwd();
const PYRUN = (script) => spawnSync("python3", ["-c", script], { encoding: "utf8", timeout: 30000 });
describe("RF-97: pyrepl helpers.data — tabular ops via stdlib", () => {
    it("RF-97: data.read_csv / write_csv round-trip preserves headers + rows", () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rf97-data-"));
        const csv = path.join(tmp, "t.csv");
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import data
rows = [{"name":"a","v":1},{"name":"b","v":2}]
data.write_csv("${csv}", rows)
back = data.read_csv("${csv}")
print(back[0]["name"], back[1]["v"])
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("a 2");
        fs.rmSync(tmp, { recursive: true, force: true });
    }, 30_000);
    it("RF-97: data.where + group_by compress a 4-line pandas-style op into ~3 calls", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import data
rows = [{"team":"A","x":1},{"team":"B","x":2},{"team":"A","x":3},{"team":"B","x":4}]
m = data.aggregate(rows, "team", lambda v: sum(r["x"] for r in v))
print(m["A"] + m["B"])
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("10");
    }, 30_000);
});
describe("RF-97: pyrepl helpers.stats — descriptive statistics", () => {
    it("RF-97: stats.summary returns {n, min, max, mean, median, stdev}", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import stats
s = stats.summary([1, 2, 3, 4, 5])
print(s["n"], s["mean"], s["median"])
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("5 3.0 3");
    }, 30_000);
    it("RF-97: stats.correl on perfectly correlated data = 1.0", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import stats
print(round(stats.correl([1, 2, 3, 4], [2, 4, 6, 8]), 6))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("1.0");
    }, 30_000);
});
describe("RF-97: pyrepl helpers.validate — JSON-schema subset", () => {
    it("RF-97: validate.against_schema accepts a valid object and reports errors for invalid ones", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import validate
schema = {"type":"object","required":["name"],"properties":{"name":{"type":"string","minLength":2},"age":{"type":"integer","minimum":0}}}
ok1, errs1 = validate.against_schema({"name":"ab","age":3}, schema)
ok2, errs2 = validate.against_schema({"name":"a","age":-1}, schema)
print(ok1, len(errs2))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toMatch(/True [12]/);
    }, 30_000);
});
describe("RF-97: pyrepl helpers.dates — ISO arithmetic", () => {
    it("RF-97: dates.diff gives the correct seconds between two ISO strings", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import dates
print(int(dates.diff("2026-01-01T00:00:00Z", "2026-01-01T01:00:00Z")))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("3600");
    }, 30_000);
    it("RF-97: dates.shift advances by N days", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import dates
print(dates.shift("2026-01-01T00:00:00Z", days=10))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("2026-01-11T00:00:00Z");
    }, 30_000);
});
describe("RF-97: pyrepl helpers.llm — token estimation + chunking", () => {
    it("RF-97: llm.estimate_tokens uses the chars/4 heuristic", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import llm
print(llm.estimate_tokens("abcdefghijklmnop"), llm.estimate_tokens(""))
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("4 1");
    }, 30_000);
    it("RF-97: llm.chunk splits within token budget (no chunk exceeds limit)", () => {
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import llm
text = " ".join(["word"] * 200)
chunks = llm.chunk(text, max_tokens=10)
print(len(chunks), all(llm.estimate_tokens(c) <= 10 for c in chunks))
`);
        expect(r.status).toBe(0);
        // 200 words * 5 chars = 1000 chars / (40 chars/10 tokens) = 25 chunks
        const parts = r.stdout.trim().split(" ");
        expect(parseInt(parts[0] ?? "0")).toBeGreaterThanOrEqual(20);
        expect(parts[1] ?? "").toBe("True");
    }, 30_000);
});
describe("RF-97: pyrepl helpers.pi — read project + global config", () => {
    it("RF-97: pi.project_config() reads .pi/settings.json", () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rf97-pi-"));
        fs.mkdirSync(path.join(tmp, ".pi"), { recursive: true });
        fs.writeFileSync(path.join(tmp, ".pi", "settings.json"), JSON.stringify({ packages: ["../myext"] }));
        const r = PYRUN(`
import sys; sys.path.insert(0, "${ROOT}/src/python")
from helpers import pi
cfg = pi.project_config("${tmp}")
print(cfg.get("packages", ["?"])[0])
`);
        expect(r.status).toBe(0);
        expect(r.stdout.trim()).toBe("../myext");
        fs.rmSync(tmp, { recursive: true, force: true });
    }, 30_000);
});
