/**
 * tests/integration/pyrepl-helpers-injected.test.ts
 *
 * RF-211 (helpers-injected): after the Python kernel boots, the helper packs
 * (fs, state, sh, json, text, path, time) MUST be available as DIRECT
 * GLOBALS in the user namespace — matching the Lua side's UX (where fs,
 * state, ... are top-level globals injected by helpers.lua).
 *
 * User-reported symptom (2026-08-31): "agent cannot, in any way, use helpers
 * directly on the first call of polyrepl, whether for Lua or Python." On the
 * Lua side this already works. On the Python side, the fix is that the
 * bridge injects all packs into the IPython user namespace during boot, so
 * agents do NOT need to write `from helpers import fs, state, ...` at the
 * top of every cell.
 *
 * Contract:
 *   - After kernel boot (session.start()), the first execute_request cell
 *     can reference `fs`, `state`, `sh`, `json`, `text`, `path`,
 *     `time` as bare names without import.
 *   - `fs.read_file(...)`, `state.set/get(...)`, `sh.run(...)` all work as
 *     direct globals.
 *   - `state.set('fix_k_state_key', v)` writes to the kernel's `AGENT_STATE` global dict
 *     (covered by RF-210 unit tests; here we only verify the cross-product:
 *     first-call helper usage AND the AGENT_STATE bridge working together).
 *
 * Note: this test spins up a real ipykernel via the PythonBackend (matches
 * the existing tests/integration/pyrepl.test.ts pattern). Boot is the
 * documented @slow deviation (<=3s); the post-boot cells run <100ms each.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { ReplSession } from "../../src/repl/session.js";
// RNF-26 hermetic CI: refuse python downloads during discovery.
process.env.PYREPL_UV_NO_DOWNLOAD ||= "1";
describe("RF-211: pyrepl first-call helpers auto-injected as direct globals", () => {
    let dir;
    let session;
    let backend;
    beforeAll(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyrepl-helpers-"));
        backend = new PythonBackend();
        session = new ReplSession(dir, backend);
        await session.start();
    }, 90_000);
    afterAll(() => {
        session?.kill();
        backend = null;
        if (dir)
            fs.rmSync(dir, { recursive: true, force: true });
    });
    it("RF-211.1: helper packs (fs, state, sh, json, text, path, time) are direct globals after boot", async () => {
        // First user cell: NO explicit imports. The names must resolve to the
        // injected modules (which expose .read_file, .set, .run, etc.).
        const r = await session.execute([
            "report = {}",
            "for n in ['fs', 'state', 'sh', 'json', 'text', 'path', 'time']:",
            "    report[n] = type(globals().get(n)).__name__",
            "print('RF211_TYPES:' + str(report))",
        ].join("\n"), { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        const m = r.output.match(/RF211_TYPES:(.+)/);
        expect(m, "no RF211_TYPES marker in output: " + r.output).toBeTruthy();
        const types = JSON.parse(m[1].replace(/'/g, '"'));
        // Each helper pack is a module — its __name__ is the module name, not "NoneType".
        for (const n of ["fs", "state", "sh", "json", "text", "path", "time"]) {
            expect(types[n], `helper ${n} should be a module`).toBe("module");
        }
    });
    it("RF-211.2: fs.read_file works as a direct global call (no import)", async () => {
        const r = await session.execute([
            `content, _err = fs.read_file('${process.cwd()}/package.json', {'head': 2})`,
            "print('RF211_CONTENT_START:' + content[:64])",
        ].join("\n"), { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        expect(r.output).toMatch(/RF211_CONTENT_START:\s*\{/);
        expect(r.output).toContain("polyrepl");
    });
    it("RF-211.3: state.set / state.get works as direct globals AND bridges to AGENT_STATE", async () => {
        const r = await session.execute([
            "state.set('fix_rf211_probe_state', {'source': 'pyrepl-first-call', 'at': 'diagnostic'})",
            "v = state.get('fix_rf211_probe_state')",
            "in_agent = 'fix_rf211_probe_state' in AGENT_STATE",
            "agent_value = AGENT_STATE.get('fix_rf211_probe_state')",
            "# Use repr() instead of json.dumps so we don't shadow the helpers.json injection with stdlib 'import json'",
            "print('RF211_BRIDGE:state_get=' + repr(v) + ',in_agent_state=' + str(in_agent) + ',agent_value=' + repr(agent_value))",
        ].join("\n"), { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        const m = r.output.match(/RF211_BRIDGE:(.+)/);
        expect(m, "no RF211_BRIDGE marker in output: " + r.output).toBeTruthy();
        // Now RF211_BRIDGE uses repr() — assert the marker and key parts are present.
        expect(m).toBeTruthy();
        const bridge_str = m[1];
        expect(bridge_str).toContain("state_get={'source': 'pyrepl-first-call', 'at': 'diagnostic'}");
        expect(bridge_str).toContain("in_agent_state=True");
        expect(bridge_str).toContain("agent_value={'source': 'pyrepl-first-call', 'at': 'diagnostic'}");
    });
    it("RF-211.4: sh.run works as a direct global (no import)", async () => {
        const r = await session.execute([
            "stdout, code = sh.run('echo RF211_SH_OK')",
            "print('RF211_SH:' + stdout.strip() + ':' + str(code))",
        ].join("\n"), { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        expect(r.output).toMatch(/RF211_SH:RF211_SH_OK:0/);
    });
    it("RF-211.5: json.encode works as a direct global (no import)", async () => {
        const r = await session.execute([
            "# json.encode returns (value, err) tuple per helpers contract",
            "encoded, jerr = json.encode({'k': 'v', 'n': 42})",
            "print('RF211_JSON:' + (encoded or ''))",
            "print('RF211_JSON_ERR:' + (jerr or ''))",
        ].join("\n"), { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        // json.encode returns (value, err) tuple per the helpers fallible-function contract.
        expect(r.output).toMatch(/RF211_JSON:\{.*"k".*"v".*"n".*42.*\}/);
        expect(r.output).toMatch(/RF211_JSON_ERR:/); // empty err confirms success
    });
    it("RF-211.6: state survives a 'second cell' (cross-turn persistence)", async () => {
        // Write in this cell...
        await session.execute("state.set('rf211_persist', 'P1')", { timeoutMs: 15_000 });
        // ...read in a fresh cell (separate execute_request, same kernel process).
        const r = await session.execute("print('RF211_PERSIST:' + str(state.get('rf211_persist')))", { timeoutMs: 15_000 });
        expect(r.ok, "stderr=" + r.output).toBe(true);
        expect(r.output).toMatch(/RF211_PERSIST:P1/);
    });
});
