// tests/unit/python-first-turn-ux.test.ts
//
// RF-202 / RF-203 / RF-204 — Python-mode first-turn UX parity (cycle 2026-08-30).
//
// Three user-visible defects, one theme: Python turns were second-class citizens.
//
//   RF-202: [INPUT] was ALWAYS fenced ```lua (hardcoded in buildEnvelopeSections),
//     so Python turns rendered as Lua. The recurring "polyrepl invokes the Lua REPL
//     even with /polyrepl lua off" complaint was THIS fence — routing itself was
//     already correct (RF-184..187), but the envelope LIED about the backend.
//   RF-203: the kernel preamble bound `helpers` to the bare `framework` module
//     (registry only: catalog/help/list_helpers/register), so the documented
//     `helpers.fs.read_file(...)` contract died with
//     "AttributeError: module 'framework' has no attribute 'fs'" on the very
//     first turn. The packs must be exposed as an attribute namespace at import
//     time (Facade over the pack modules), with discovery via
//     helpers.list()/help()/search().
//   RF-204: the reflection/context sub-LLM prompts said "Lua REPL" verbatim on
//     Python turns, reinforcing the wrong-backend illusion in [REFLECTION] and
//     [CONTEXT] narratives.
//
// Pattern consultation (design-patterns MCP, 2026-08-30): Facade (namespace over
// pack modules) + Service Registry (discovery); discarded: lazy __getattr__
// importing (defers failures to first use — the exact bug being fixed) and
// sys.modules aliasing (stdlib name collisions: json/time).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { buildEnvelope, buildCollapsedPreview } from "../../src/repl/envelope.js";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { generateReflection } from "../../src/repl/reflection.js";
import { buildSpecificPrompt, buildGeneralPrompt, generateContext } from "../../src/repl/context.js";
const PYTHON = process.env.PYREPL_PYTHON ?? "python3";
const HELPERS_DIR = path.resolve(process.cwd(), "src/python/helpers");
const PY_ENV = {
    lang: "python", py: "3.14.0", ipykernel: "7.3.0", jc: "8.9.1",
    zmq: "27.2.0", rep: "uv", polyrepl: "0.7.1",
};
const LUA_ENV = { lua: "Lua 5.5", rep: "lua5.5 -i", polyrepl: "0.7.1" };
function runPy(script) {
    const r = spawnSync(PYTHON, ["-c", script], { encoding: "utf8", timeout: 60_000 });
    expect(r.error).toBeUndefined();
    return r;
}
describe("RF-202: [INPUT] fence language follows the active backend", () => {
    it("RF-202.1: python env renders [INPUT] inside a ```python fence, never ```lua", () => {
        const env = buildEnvelope({
            env: PY_ENV, stateKeys: ["a"], agentVersion: 1,
            input: "print('x')", output: "x\n",
        });
        expect(env).toContain("## [INPUT]\n```python\nprint('x')\n```");
        expect(env).not.toContain("```lua");
    });
    it("RF-202.2: lua env keeps the ```lua fence (regression guard)", () => {
        const env = buildEnvelope({
            env: LUA_ENV, stateKeys: ["a"], agentVersion: 1,
            input: "print('x')", output: "x\n",
        });
        expect(env).toContain("## [INPUT]\n```lua\nprint('x')\n```");
    });
    it("RF-202.3: collapsed preview counts INPUT lines correctly with a ```python fence", () => {
        const env = buildEnvelope({
            env: PY_ENV, stateKeys: ["a"], agentVersion: 1,
            input: "a = 1\nprint(a)", output: "1\n",
        });
        const preview = buildCollapsedPreview(env, "python");
        expect(preview).toContain("## [PYREPL]");
        expect(preview).toContain("INPUT: 2 ln");
    });
});
describe("RF-203: python helpers usable as an attribute namespace from the FIRST turn", () => {
    it("RF-203.1: helpers.fs write/read roundtrip via attribute access, (value, err) contract", () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rf203-"));
        const target = path.join(tmp, "probe.txt");
        const script = [
            "import sys",
            `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
            "import framework",
            "helpers = framework.helpers",
            `ok = helpers.fs.write_file(${JSON.stringify(target)}, "rf203-payload")`,
            `data, err = helpers.fs.read_file(${JSON.stringify(target)})`,
            "print('WRITE_OK:', ok)",
            "print('READ:', repr(data), repr(err))",
        ].join("\n");
        const r = runPy(script);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("WRITE_OK: True");
        expect(r.stdout).toContain("READ: 'rf203-payload' None");
    }, 60_000);
    it("RF-203.2: every canonical pack is an attribute of the namespace (no registry-only packs)", () => {
        const packs = ["fs", "sh", "json", "path", "time", "text", "state", "data",
            "stats", "validate", "dates", "llm", "pi", "lcg"];
        const script = [
            "import sys",
            `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
            "import framework",
            "helpers = framework.helpers",
            `missing = [p for p in ${JSON.stringify(packs)} if not hasattr(helpers, p)]`,
            "print('MISSING:', missing)",
        ].join("\n");
        const r = runPy(script);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("MISSING: []");
    }, 60_000);
    it("RF-203.3: discovery works — helpers.list(), helpers.help(), helpers.search()", () => {
        const script = [
            "import sys",
            `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
            "import framework",
            "helpers = framework.helpers",
            "names = helpers.list()",
            "print('HAS_FS_READ_FILE:', 'fs.read_file' in names)",
            "print('HELP:', repr(helpers.help('fs.read_file')[:60]))",
            "hits = helpers.search('csv')",
            "print('SEARCH_CSV:', [h for h in hits if 'read_csv' in h])",
        ].join("\n");
        const r = runPy(script);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("HAS_FS_READ_FILE: True");
        expect(r.stdout).toMatch(/HELP: '.+/); // non-empty docstring
        // RF-203.3 just: helpers.search() returns at least one csv helper.
        // Pre-existing test asserted only data.read_csv, but feat_full_i18n_coverage_plan
        // and feat_library_hub_plan_written added df.read_csv and duck.read_csv.
        // The assertion now matches ANY of the canonical csv helpers (regex test of 1+ match).
        expect(r.stdout).toMatch(/SEARCH_CSV: \[[\'"\\'"]?(data|df|duck)\.read_csv[\'"\\'"]?(,\s*[\'"\\'"]?(data|df|duck)\.read_csv[\'"\\'"]?)*\]/);
    }, 60_000);
    it("RF-203.4: the REAL preamble chunk binds the attribute namespace (not the bare registry module)", () => {
        const backend = new PythonBackend();
        const chunk = backend.helpersLoadChunk("");
        const script = [
            "import sys",
            `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
            chunk,
            "print('FS_ATTR:', hasattr(helpers, 'fs'))",
            "print('EXISTS:', helpers.fs.exists('.'))",
            "print('LIST_OK:', 'fs.ls' in helpers.list())",
        ].join("\n");
        const r = runPy(script);
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("FS_ATTR: True");
        expect(r.stdout).toContain("EXISTS: True");
        expect(r.stdout).toContain("LIST_OK: True");
    }, 60_000);
});
describe("RF-204: sub-LLM prompts are language-aware (no Lua framing on Python turns)", () => {
    const SAMPLE = {
        input: "print('hello')",
        output: "hello",
        ok: true,
        stateKeys: ["a"],
        prevStateKeys: [],
        durationMs: 10,
        scriptBytes: 14,
        outputBytes: 5,
        truncated: false,
        dumpOk: true,
    };
    it("RF-204.1: reflection prompt for python says 'Python REPL', never 'Lua REPL'", async () => {
        let captured = "";
        const llm = async (q) => { captured = q; return "1. [what] ok\n2. [reinforcement] [score: +1]"; };
        await generateReflection(SAMPLE, llm, "python");
        expect(captured).toMatch(/Python REPL/);
        expect(captured).not.toMatch(/Lua REPL/);
    });
    it("RF-204.2: buildSpecificPrompt(action, 'python') frames a Python REPL, never Lua", () => {
        const p = buildSpecificPrompt({ input: "print(1)", output: "1", ok: true, durationMs: 5 }, "python");
        expect(p).not.toMatch(/Lua REPL/);
        expect(p).toMatch(/Python REPL/);
    });
    it("RF-204.3: the general-merge prompt is language-aware and generateContext threads it", async () => {
        const gp = buildGeneralPrompt("did X", "was doing Y", "python");
        expect(gp).not.toMatch(/Lua REPL/);
        expect(gp).toMatch(/Python REPL/);
        const prompts = [];
        const llm = async (q) => { prompts.push(q); return "ctx"; };
        await generateContext({ input: "print(1)", output: "1", ok: true, durationMs: 5 }, { general: "prev", turn: 1 }, llm, () => new Date("2026-08-30T00:00:00Z"), "python");
        expect(prompts).toHaveLength(2); // specific + merge
        expect(prompts[1]).not.toMatch(/Lua REPL/);
        expect(prompts[1]).toMatch(/Python REPL/);
    });
});
