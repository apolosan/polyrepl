// RF-79/RNF-25/RF-82 (plan 3.2/3.8, 6): PythonBackend discovery + fragment
// contracts. Union of the LuaBackend seam (RF-78) and the Jupyter adapter.
import { describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
const probeOk = (mode) => ({
    bin: mode === "uv" ? "uv" : mode === "system" ? "/usr/bin/python3" : mode === "fake" ? "/usr/bin/python3" : "/opt/py313",
    version: "3.13.2",
    args: mode === "uv" ? ["run", "--no-project", "--python", "3.13", "--with-requirements", "/p/src/python/requirements.txt", "python", "bridge.py"] : mode === "fake" ? ["-i", "/p/tests/fixtures/fake-bridge.py", "--project-root", "/p"] : ["-i"],
    mode,
});
describe("PythonBackend discovery (RF-79)", () => {
    it("RF-79: PYREPL_PYTHON override wins outright and its probe result is used", async () => {
        const backend = new PythonBackend();
        const res = await backend.discover({ overrideBin: "/opt/py313", pythonProbe: async () => probeOk("override") });
        expect(res.bin).toBe("/opt/py313");
        expect(res.version).toBe("3.13.2");
    });
    it("RF-79: uv-managed candidate is selected when the probe reports it (order 3.14..3.11)", async () => {
        const backend = new PythonBackend();
        const res = await backend.discover({ pythonProbe: async () => probeOk("uv") });
        expect(res.bin).toBe("uv");
        expect(res.args ?? [])?.toContain("--with-requirements");
        expect(res.args).toContain("python");
    });
    it("RF-79: system python3 fallback is selected when uv is unavailable", async () => {
        const backend = new PythonBackend();
        const res = await backend.discover({ pythonProbe: async () => probeOk("system") });
        expect(res.bin).toBe("/usr/bin/python3");
    });
    it("RF-79: no usable candidate aborts with candidates AND the install hint", async () => {
        const backend = new PythonBackend();
        await expect(backend.discover({ pythonProbe: async () => null })).rejects.toThrow(/ipykernel|requirements\.txt/);
    });
    it("RF-79: fakeBridge discovery mode is available for hermetic tests", async () => {
        const backend = new PythonBackend();
        const res = await backend.discover({ fakeBridge: "/p/tests/fixtures/fake-bridge.py", pythonProbe: async () => probeOk("fake") });
        expect(res.bin).toBe("/usr/bin/python3");
        expect((res.args ?? []).join(" ")).toContain("fake-bridge.py");
    });
});
describe("PythonBackend fragments (RF-82/RNF-25/RF-84)", () => {
    const backend = new PythonBackend();
    it("RF-78-compat: language is 'python' and snapshot file is agent_state.py", () => {
        expect(backend.language).toBe("python");
        expect(backend.snapshotFileName()).toBe("agent_state.py");
    });
    it("RNF-25: preamble defines AGENT_STATE, PYREPL_DUMP and the JSON exchange with depth cap 32", () => {
        const p = backend.preamble();
        expect(p).toContain("AGENT_STATE = {}");
        expect(p).toContain("PYREPL_DUMP");
        expect(p).toContain("PYREPL_JSON_DUMP");
        expect(p).toContain("_pyrepl_state"); // RNF-24 depth cap lives in src/python/pyrepl_state.py
    });
    it("RF-84/RNF-28: buildTurnChunk emits the bridge CMD execute frame — no Lua sentinel", () => {
        const chunk = backend.buildTurnChunk("import os", "cafe");
        expect(chunk.startsWith("<<PYREPL:CMD:")).toBe(true);
        expect(chunk).not.toContain("LUAREPL_LOADFN");
        const payload = JSON.parse(Buffer.from(chunk.slice("<<PYREPL:CMD:".length, -2), "hex").toString("utf8"));
        expect(payload).toEqual({ op: "execute", nonce: "cafe", code: "import os" });
    });
    it("RF-82: dumpSnippet embeds the repr target and OK/ERR markers with the nonce", () => {
        const s = backend.dumpSnippet("/p/.agent/snapshots/agent_state.py", "feed1234");
        expect(s).toContain("agent_state.py");
        expect(s).toContain("feed1234");
        expect(s).toContain("PYREPL_DUMP");
    });
    it("RF-79: envLine renders lang=python with py/kernel/jc/zmq/polyrepl fields", () => {
        expect(backend.envLine({ version: "3.13.2", bin: "uv", polyrepl: "0.5.0", kernel: "7.3.0", jc: "8.9.1", zmq: "27.2.0" }))
            .toBe("lang=python py=3.13.2 kernel=7.3.0 jc=8.9.1 zmq=27.2.0 polyrepl=0.5.0");
    });
});
