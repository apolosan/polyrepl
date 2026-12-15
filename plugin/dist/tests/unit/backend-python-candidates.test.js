// RF-1014/RF-1015/RNF-1004 — the uv-managed Python candidate set.
//
// Why this battery exists: an interpreter is not just "the thing that runs the kernel" — it fixes the
// ABI available for provisioning. `tensorflow` (a hard CORE_LIBS target) ships wheels only for
// cp310..cp313, so a cp314 candidate can NEVER verify, and RF-806 arms the persistence overlay only
// when EVERY target verifies. A 3.14 candidate therefore made the overlay permanently inert and hid
// all 32 provisioned libraries from the kernel. These tests pin the candidate set and its order.
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
// The spawn seam: `defaultProbe` -> `runProbe` -> spawn. Hoisted so the mock factory can reach it.
const h = vi.hoisted(() => ({
    calls: [],
    // returns the probe stdout when the candidate should succeed, or null to simulate a failure
    respond: (_args) => null,
}));
vi.mock("node:child_process", () => ({
    spawn: (bin, args) => {
        h.calls.push([bin, ...args]);
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.kill = () => { };
        setImmediate(() => {
            const out = h.respond(args);
            if (out === null) {
                child.emit("close", 1);
                return;
            }
            child.stdout.emit("data", Buffer.from(out, "utf8"));
            child.emit("close", 0);
        });
        return child;
    },
}));
const { PythonBackend } = await import("../../src/repl/backend-python.js");
const PROBE_OK = "3.13.2 7.3.0 8.9.1 27.2.0";
/** A projectRoot with no overlay sentinel, so each candidate is attempted exactly once. */
const BARE_ROOT = "/nonexistent/polyrepl-candidate-test";
function requestedVersion(args) {
    const i = args.indexOf("--python");
    return i >= 0 ? (args[i + 1] ?? null) : null;
}
function uvAttempts() {
    return h.calls.filter((c) => c[0] === "uv").map((c) => requestedVersion(c));
}
describe("uv-managed candidate set (RF-1014)", () => {
    beforeEach(() => {
        h.calls.length = 0;
        h.respond = () => PROBE_OK;
    });
    it("RF-1014: the FIRST uv candidate is 3.14, the declared head of the set", async () => {
        const res = await new PythonBackend().discover({ projectRoot: BARE_ROOT });
        expect(res.bin).toBe("uv");
        expect(requestedVersion(res.args ?? [])).toBe("3.14");
    });
    it("RF-1014: the attempted candidate sequence is exactly 3.14, 3.13, 3.12, 3.11", async () => {
        h.respond = () => null; // every candidate fails, so the full sequence is exercised
        await expect(new PythonBackend().discover({ projectRoot: BARE_ROOT })).rejects.toThrow();
        expect(uvAttempts()).toEqual(["3.14", "3.13", "3.12", "3.11"]);
    });
    it("RF-1014: the abort diagnostic advertises the full 3.14/3.13/3.12/3.11 set", async () => {
        h.respond = () => null;
        let message = "";
        try {
            await new PythonBackend().discover({ projectRoot: BARE_ROOT });
        }
        catch (error) {
            message = String(error.message);
        }
        expect(message).toMatch(/3\.14\/3\.13\/3\.12\/3\.11/);
    });
});
describe("candidate fallback within the set (RF-1015)", () => {
    beforeEach(() => {
        h.calls.length = 0;
    });
    it("RF-1015: when 3.14 fails to probe, 3.13 is selected", async () => {
        h.respond = (args) => (requestedVersion(args) === "3.13" ? PROBE_OK : null);
        const res = await new PythonBackend().discover({ projectRoot: BARE_ROOT });
        expect(res.bin).toBe("uv");
        expect(requestedVersion(res.args ?? [])).toBe("3.13");
        expect(uvAttempts()).toEqual(["3.14", "3.13"]);
    });
    it("RF-1015: when only the last candidate probes, 3.11 is selected", async () => {
        h.respond = (args) => (requestedVersion(args) === "3.11" ? PROBE_OK : null);
        const res = await new PythonBackend().discover({ projectRoot: BARE_ROOT });
        expect(requestedVersion(res.args ?? [])).toBe("3.11");
        expect(uvAttempts()).toEqual(["3.14", "3.13", "3.12", "3.11"]);
    });
    it("RF-1015: an unparsable probe output is a failure, not a silent success", async () => {
        h.respond = (args) => {
            const v = requestedVersion(args);
            if (v === "3.12")
                return "not-a-version-line"; // parsable failure for the middle candidate
            return v === "3.11" ? PROBE_OK : null;
        };
        const res = await new PythonBackend().discover({ projectRoot: BARE_ROOT });
        expect(requestedVersion(res.args ?? [])).toBe("3.11");
    });
});
describe("candidate-set drift guard (RNF-1004)", () => {
    const root = path.resolve(__dirname, "..", "..");
    const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
    function codeSet() {
        const m = /const PY_VERSIONS = \[([^\]]*)\]/.exec(read("src/repl/backend-python.ts"));
        return m ? (m[1] ?? "").match(/"(\d+\.\d+)"/g)?.map((s) => s.replace(/"/g, "")) ?? [] : [];
    }
    function agentsMdSet() {
        const m = /uv`-managed pinned \(([\d.]+(?:\/[\d.]+)*)\)/.exec(read("AGENTS.md"));
        return m ? (m[1] ?? "").split("/") : [];
    }
    function requirementsSet() {
        const m = /uv-managed \((\d+\.\d+(?:\/\d+\.\d+)*)/.exec(read("tests/REQUIREMENTS.md"));
        return m ? (m[1] ?? "").split("/") : [];
    }
    it("RNF-1004: PY_VERSIONS, AGENTS.md and REQUIREMENTS.md declare the same candidate set", () => {
        const code = codeSet();
        expect(code).toEqual(["3.14", "3.13", "3.12", "3.11"]);
        expect(agentsMdSet()).toEqual(code);
        expect(requirementsSet()).toEqual(code);
    });
});
