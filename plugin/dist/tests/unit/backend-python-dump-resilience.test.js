// RF-310..RF-313: dumpSnippet resilience. The Python backend must NEVER let a
// dump failure (PYREPL_DUMP / PYREPL_JSON_DUMP raising) erase the AGENT_STATE
// key enumeration or the <<PYREPL_RET>> frames. The host (session.ts:546-549)
// collects the RET frames into res.returns[0..2]; persistSnapshot
// (session.ts:237-239) derives stateKeys from them. If the RET frames are
// lost, the [STATE] block in the [PYREPL] envelope renders zero entries even
// when AGENT_STATE in the kernel still holds the data (RF-310/311).
//
// Symmetry: Lua's dumpSnippet (backend-lua.ts:156) uses
// (LUAREPL_DUMP and LUAREPL_DUMP(path)) or -1 graceful fallback and runs the
// key enumeration unconditionally. The Python backend must mirror this
// resilience (Bulkhead pattern: fault isolation between the side-effect path
// and the reporting path).
import { describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
describe("PythonBackend dumpSnippet resilience (RF-310..RF-313)", () => {
    const backend = new PythonBackend();
    const PATH = "/p/.agent/snapshots/agent_state.py";
    const JSON = "/p/.agent/snapshots/agent_state.json";
    const NONCE = "feed1234";
    // RF-310: PYREPL_DUMP failure must not erase the AGENT_STATE key enumeration.
    // Static assertion: the line that enumerates the keys (`_ks = sorted(...)`)
    // must live OUTSIDE the try block that wraps PYREPL_DUMP. If the dump throws
    // and the enumeration is inside the try, the except branch skips the RET
    // writes and the host sees an empty key list.
    it("RF-310: AGENT_STATE key enumeration is outside the try block that wraps PYREPL_DUMP", () => {
        const s = backend.dumpSnippet(PATH, NONCE);
        const tryIdx = s.indexOf("try:");
        const ksIdx = s.indexOf("_ks = sorted");
        const errIdx = s.indexOf("except Exception");
        expect(tryIdx).toBeGreaterThanOrEqual(0);
        expect(ksIdx).toBeGreaterThanOrEqual(0);
        expect(errIdx).toBeGreaterThan(tryIdx);
        // The key enumeration must NOT sit between tryIdx and errIdx.
        expect(ksIdx < tryIdx || ksIdx > errIdx).toBe(true);
    });
    // RF-311: Same invariant for the JSON dump path (when opts.jsonPath is set).
    it("RF-311: key enumeration is outside the try block that wraps PYREPL_JSON_DUMP", () => {
        const s = backend.dumpSnippet(PATH, NONCE, { jsonPath: JSON });
        const tryIdx = s.indexOf("try:");
        const ksIdx = s.indexOf("_ks = sorted");
        const errIdx = s.indexOf("except Exception");
        // With jsonPath set the snippet must reference PYREPL_JSON_DUMP ...
        expect(s).toContain("PYREPL_JSON_DUMP");
        expect(s).toContain(JSON);
        // ... and the key enumeration still sits outside the try.
        expect(tryIdx).toBeGreaterThanOrEqual(0);
        expect(ksIdx).toBeGreaterThanOrEqual(0);
        expect(errIdx).toBeGreaterThan(tryIdx);
        expect(ksIdx < tryIdx || ksIdx > errIdx).toBe(true);
    });
    // RF-312: Dump failure must degrade to a -1 sentinel and still terminate
    // with the :OK>> marker. The host's persistSnapshot treats -1 as a failure
    // signal (keyCount < 0 || bytes === 0 -> throw) but never loses the key
    // list. We assert: when dumps fail the snippet writes -1 in place of the
    // dump result, and still ends with :OK>> — not :ERR>> — so the parser's
    // pendingReturns accumulator is populated.
    it("RF-312: PYREPL_DUMP failure path downgrades _n to -1 and still terminates :OK>>", () => {
        const s = backend.dumpSnippet(PATH, NONCE);
        // The Python try branch must catch dump exceptions and downgrade _n to -1
        // (mirror of Lua's (LUAREPL_DUMP and ...) or -1), then fall through to the
        // RET writes outside the try.
        expect(s).toMatch(/except[^\n]*\n[^\n]*_n\s*=\s*-1/s);
        // :OK>> marker must still be present.
        expect(s).toContain(`<<PYREPL:${NONCE}:OK>>`);
    });
    // RF-313: Parity — the emitted RET frames use the same hexlified envelope
    // shape regardless of which dump path (native vs JSON) is active. The Lua
    // backend emits 3 RETs in a fixed order: key count, joined keys, dump
    // result. Python must emit the same 3 in the same order.
    it("RF-313: snippet emits exactly three <<PYREPL_RET>> frames in fixed order (count, keys, dumpResult)", () => {
        const s = backend.dumpSnippet(PATH, NONCE);
        const retIdx = [];
        let i = 0;
        while (true) {
            const j = s.indexOf("<<PYREPL_RET>>", i);
            if (j < 0)
                break;
            retIdx.push(j);
            i = j + 1;
        }
        expect(retIdx.length).toBe(3);
        // First RET encodes len(_ks) — must come before the second RET which
        // encodes ",".join(_ks) — must come before the third RET which encodes
        // str(_n).
        const lenIdx = s.indexOf("str(len(_ks))");
        const joinIdx = s.indexOf('",".join(_ks)');
        const dumpResultIdx = s.indexOf("str(_n)");
        expect(lenIdx).toBeGreaterThanOrEqual(0);
        expect(joinIdx).toBeGreaterThan(lenIdx);
        expect(dumpResultIdx).toBeGreaterThan(joinIdx);
    });
    // Behavioural test (RF-313 supplement): actually EXECUTE the snippet with a
    // PYREPL_DUMP that raises, and assert the host receives 3 RET frames so
    // [STATE] still shows the keys. Uses the bundled Python interpreter.
    it("RF-313-beh: executing the snippet with a failing PYREPL_DUMP still emits 3 RET frames", async () => {
        const s = backend.dumpSnippet(PATH, NONCE);
        // Replace PYREPL_DUMP with a function that always raises, plus seed
        // AGENT_STATE so the post-failure key enumeration still produces values.
        const prelude = [
            "import sys, ast as _ast, binascii as _b",
            "AGENT_STATE = {'a': 1, 'b': 2, 'c': [3, 4]}",
            "def PYREPL_DUMP(path):",
            "    raise RuntimeError('simulated dump failure')",
            "def PYREPL_JSON_DUMP(path):",
            "    raise RuntimeError('simulated json dump failure')",
            "",
        ].join("\n");
        // The dumpSnippet is wrapped in its own try/except; we strip that and let
        // our outer driver observe the RET frames.
        const program = prelude + s;
        const { spawnSync } = await import("node:child_process");
        const py = spawnSync("python3", ["-c", program], { encoding: "utf8" });
        expect(py.status).toBe(0);
        const retLines = (py.stdout.split("\n")).filter((l) => l.startsWith("<<PYREPL_RET>>"));
        expect(retLines.length).toBe(3);
        // First RET decodes to the key count.
        const decoded = retLines.map((l) => Buffer.from(l.slice("<<PYREPL_RET>>".length), "hex").toString("utf8"));
        expect(Number(decoded[0])).toBe(3); // a, b, c
        expect(decoded[1].split(",")).toEqual(["a", "b", "c"]);
        expect(decoded[2]).toBe("-1"); // degraded sentinel
    });
});
