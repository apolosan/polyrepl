/**
 * tests/unit/jsrepl-learner-python.test.ts
 *
 * RF-2015 (JS surface) / RF-2006 / RF-2007 / RF-2004 / RNF-2011 / RNF-2006:
 * the JSREPL must drive the unsupervised-learning CLI through a PYTHON interpreter.
 *
 * Root cause under test: jsrepl.ts forwarded `session.interpreterBin` into
 * runRecommendCli/runRecordTurnCli. For the JS backend that value is the `node`
 * binary (JsBackend.spawnArgs returns [], so discovery yields bin=node, args=[]).
 * The shared invoker then built `node -m learning.recommend ...`, so every JS turn
 * capture -> AE encode -> store -> cluster/kNN -> recommend pass died silently and
 * recommendations.json / v3_status.json could never refresh from JS activity.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveLearnerPython, resetLearnerPythonCacheForTests, learnerCliOptionsFor, isJsInterpreterBinary, } from "../../src/repl/learner-python.js";
import { resolveLearnerCommand, runRecommendCli, runRecordTurnCli } from "../../src/repl/learning-v3.js";
const UV_ARGS = ["run", "--no-project", "--python", "3.13", "--with-requirements", "req.txt", "python"];
function uvDiscovery() {
    return { bin: "uv", version: "3.13.0", args: UV_ARGS };
}
let root;
beforeEach(() => {
    resetLearnerPythonCacheForTests();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-learnerpy-"));
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
describe("resolveLearnerPython (RF-2015 JS surface)", () => {
    it("RF-2015: resolves the Python discovery bin plus its argv prefix, never the JS interpreter", async () => {
        const r = await resolveLearnerPython(root, { discover: async () => uvDiscovery() });
        expect(r).toEqual({ command: "uv", argvPrefix: UV_ARGS });
    });
    it("RF-JSL-05: rejects a node discovery result instead of silently forwarding it", async () => {
        const r = await resolveLearnerPython(root, { discover: async () => ({ bin: "node", version: "24.16.0", args: [] }) });
        expect(r).toBeUndefined();
    });
    it("RF-JSL-02: a system python3 discovery yields an EMPTY argv prefix", async () => {
        const r = await resolveLearnerPython(root, { discover: async () => ({ bin: "python3", version: "3.13.1", args: [] }) });
        expect(r).toEqual({ command: "python3", argvPrefix: [] });
    });
    it("RF-JSL-03: memoizes the discovery per project root (one probe for repeated turns)", async () => {
        let calls = 0;
        const discover = async () => { calls += 1; return uvDiscovery(); };
        await resolveLearnerPython(root, { discover });
        await resolveLearnerPython(root, { discover });
        await resolveLearnerPython(root, { discover });
        expect(calls).toBe(1);
    });
    it("RF-JSL-03: different project roots probe independently", async () => {
        const other = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-learnerpy-b-"));
        let calls = 0;
        const discover = async () => { calls += 1; return uvDiscovery(); };
        await resolveLearnerPython(root, { discover });
        await resolveLearnerPython(other, { discover });
        expect(calls).toBe(2);
        fs.rmSync(other, { recursive: true, force: true });
    });
    it("RF-JSL-04: a discovery failure degrades to undefined and reports the reason", async () => {
        const seen = [];
        const r = await resolveLearnerPython(root, {
            discover: async () => { throw new Error("RF-79: no usable Python interpreter found"); },
            onDegrade: (reason) => seen.push(reason),
        });
        expect(r).toBeUndefined();
        expect(seen).toHaveLength(1);
        expect(seen[0]).toContain("no usable Python");
    });
    it("RNF-2011: a discovery failure never throws out of the resolver", async () => {
        let threw = false;
        try {
            await resolveLearnerPython(root, { discover: async () => { throw new Error("boom"); } });
        }
        catch {
            threw = true;
        }
        expect(threw).toBe(false);
    });
});
describe("learnerCliOptionsFor (RF-2006 / RF-2007)", () => {
    it("RF-2006: hands the invoker a pythonBin that is NOT the JS session interpreter", async () => {
        const opts = await learnerCliOptionsFor(root, { discover: async () => uvDiscovery() });
        expect(opts.pythonBin).toBe("uv");
        expect(opts.argvPrefix).toEqual(UV_ARGS);
        expect(opts.pythonBin).not.toBe("node");
    });
    it("RF-2015: the resolved pair composes into the exact learner argv shape", async () => {
        const opts = await learnerCliOptionsFor(root, { discover: async () => uvDiscovery() });
        const cmd = resolveLearnerCommand(opts);
        expect(cmd.command).toBe("uv");
        expect(cmd.argvPrefix).toEqual(UV_ARGS);
        const calls = [];
        runRecommendCli(root, "situation-body", 4, {
            pythonBin: cmd.command,
            argvPrefix: cmd.argvPrefix,
            env: {},
            execute: (_command, argv) => { calls.push(argv); return JSON.stringify({ ok: true }); },
        });
        expect(calls[0]).toEqual([
            ...UV_ARGS, "-m", "learning.recommend",
            "--project-root", root, "--env-text", "situation-body", "--top-k", "4",
        ]);
    });
    it("RF-2004: record-turn uses the same resolved interpreter", async () => {
        const opts = await learnerCliOptionsFor(root, { discover: async () => uvDiscovery() });
        const calls = [];
        runRecordTurnCli(root, "env", "act", 7, "t-1", {
            pythonBin: opts.pythonBin,
            argvPrefix: opts.argvPrefix,
            env: {},
            execute: (_c, argv) => { calls.push(argv); return JSON.stringify({ ok: true }); },
        });
        expect(calls[0].slice(0, UV_ARGS.length + 2)).toEqual([...UV_ARGS, "-m", "learning.recommend"]);
        expect(calls[0]).toEqual(expect.arrayContaining(["--record-turn", "--score", "7"]));
    });
    it("RNF-2006: when Python cannot be resolved the invoker keeps its documented fallback", async () => {
        const opts = await learnerCliOptionsFor(root, { discover: async () => { throw new Error("none"); } });
        expect(opts.pythonBin).toBeUndefined();
        expect(resolveLearnerCommand({ ...opts, env: { PYREPL_PYTHON: "/custom/python3" } }).command).toBe("/custom/python3");
        expect(resolveLearnerCommand({ ...opts, env: {} })).toEqual({ command: "python3", argvPrefix: [] });
    });
});
describe("isJsInterpreterBinary (RF-JSL-05 guard)", () => {
    it("RF-JSL-05: flags bare node, absolute node paths, and node-with-suffix names", () => {
        expect(isJsInterpreterBinary("node")).toBe(true);
        expect(isJsInterpreterBinary("/usr/bin/node")).toBe(true);
        expect(isJsInterpreterBinary("/usr/local/bin/nodejs")).toBe(true);
        expect(isJsInterpreterBinary("uv")).toBe(false);
        expect(isJsInterpreterBinary("python3")).toBe(false);
        expect(isJsInterpreterBinary("/opt/uv/toolchain/bin/python")).toBe(false);
    });
});
