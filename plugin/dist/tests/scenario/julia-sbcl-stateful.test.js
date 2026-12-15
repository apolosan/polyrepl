// RF-JR-44..48 / RF-LP-44..48: real stateful execution, no binary-based skips.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJuliaSession, resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { getSbclSession, resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";
afterEach(() => {
    resetJuliaSessionsForTests();
    resetSbclSessionsForTests();
});
describe("Julia REPL stateful execution (RF-JR-44..48)", () => {
    it("RF-JR-44: assignments persist across calls", async () => {
        const session = getJuliaSession("scenario-julia-basic");
        try {
            const r1 = await session.execute("x = 5");
            expect(r1.ok, r1.error).toBe(true);
            const r2 = await session.execute("x");
            expect(r2.ok, r2.error).toBe(true);
            expect(r2.value).toMatch(/5/);
        }
        finally {
            session.kill();
        }
    });
    it("RF-JR-45: AGENT_STATE survives between calls", async () => {
        const session = getJuliaSession("scenario-julia-state");
        try {
            expect((await session.execute('AGENT_STATE["hello"] = "world"')).ok).toBe(true);
            const read = await session.execute('AGENT_STATE["hello"]');
            expect(read.ok, read.error).toBe(true);
            expect(read.value).toContain("world");
        }
        finally {
            session.kill();
        }
    });
    it("RF-JR-46: helper read_file is loaded and callable", async () => {
        const session = getJuliaSession("scenario-julia-helpers");
        try {
            const r = await session.execute('PolyreplHelpers.read_file("/path/that/does/not/exist")');
            expect(r.ok, r.error).toBe(true);
            expect(r.value).toBe("nothing");
        }
        finally {
            session.kill();
        }
    });
    it("RF-JR-47: a multiline turn executes as one frame", async () => {
        const session = getJuliaSession("scenario-julia-multiline");
        try {
            const r = await session.execute("multi_x = 2\nmulti_y = multi_x + 3\nmulti_y");
            expect(r.ok, r.error).toBe(true);
            expect(r.value).toBe("5");
        }
        finally {
            session.kill();
        }
    });
    it("RF-JR-48: language errors are reported as ERR and the process remains usable", async () => {
        const session = getJuliaSession("scenario-julia-errors");
        try {
            const bad = await session.execute('error("expected probe")');
            expect(bad.ok).toBe(false);
            expect(bad.error).toContain("expected probe");
            const good = await session.execute("20 + 22");
            expect(good.ok, good.error).toBe(true);
            expect(good.value).toBe("42");
        }
        finally {
            session.kill();
        }
    });
    it("RF-JR-50: AGENT_STATE survives a fresh Julia process through canonical JSON snapshots", async () => {
        const root = mkdtempSync(join(tmpdir(), "polyrepl-julia-snapshot-"));
        try {
            let session = getJuliaSession(root);
            const set = await session.execute('AGENT_STATE["cross_process"] = "julia-snapshot"');
            expect(set.ok, set.error).toBe(true);
            session.kill();
            resetJuliaSessionsForTests();
            session = getJuliaSession(root);
            const read = await session.execute('AGENT_STATE["cross_process"]');
            expect(read.ok, read.error).toBe(true);
            expect(read.value).toContain("julia-snapshot");
        }
        finally {
            resetJuliaSessionsForTests();
            rmSync(root, { recursive: true, force: true });
        }
    });
    it("RF-JR-49: timeout kills a blocked child and the session recovers", async () => {
        const session = getJuliaSession("scenario-julia-timeout");
        try {
            expect((await session.execute("1 + 1")).ok).toBe(true); // finish boot before timing
            const timed = await session.execute("sleep(0.5)", 40);
            expect(timed.ok).toBe(false);
            expect(timed.error).toContain("timeout");
            const recovered = await session.execute("6 * 7", 15_000);
            expect(recovered.ok, recovered.error).toBe(true);
            expect(recovered.value).toBe("42");
        }
        finally {
            session.kill();
        }
    });
});
describe("SBCL REPL stateful execution (RF-LP-44..48)", () => {
    it("RF-LP-44: global variables persist across calls", async () => {
        const session = getSbclSession("scenario-sbcl-basic");
        try {
            const r1 = await session.execute("(defparameter *x* 5)");
            expect(r1.ok, r1.error).toBe(true);
            const r2 = await session.execute("*x*");
            expect(r2.ok, r2.error).toBe(true);
            expect(r2.value).toContain("5");
        }
        finally {
            session.kill();
        }
    });
    it("RF-LP-45: *agent-state* helper API persists between calls", async () => {
        const session = getSbclSession("scenario-sbcl-state");
        try {
            const set = await session.execute('(state-set "hello" "world")');
            expect(set.ok, set.error).toBe(true);
            const get = await session.execute('(state-get "hello")');
            expect(get.ok, get.error).toBe(true);
            expect(get.value).toContain("world");
        }
        finally {
            session.kill();
        }
    });
    it("RF-LP-46: helper read-file loads and handles a missing path", async () => {
        const session = getSbclSession("scenario-sbcl-helpers");
        try {
            const r = await session.execute('(read-file "/path/that/does/not/exist")');
            expect(r.ok, r.error).toBe(true);
            expect(r.value).toContain("NIL");
        }
        finally {
            session.kill();
        }
    });
    it("RF-LP-47: multiline Lisp forms execute in order as one frame", async () => {
        const session = getSbclSession("scenario-sbcl-multiline");
        try {
            const r = await session.execute("(defparameter *multi* 1)\n(setf *multi* (+ *multi* 4))\n*multi*");
            expect(r.ok, r.error).toBe(true);
            expect(r.value).toContain("5");
        }
        finally {
            session.kill();
        }
    });
    it("RF-LP-48: evaluation errors are returned and do not kill the process", async () => {
        const session = getSbclSession("scenario-sbcl-errors");
        try {
            const bad = await session.execute('(error "expected probe")');
            expect(bad.ok).toBe(false);
            expect(bad.error).toContain("expected probe");
            const good = await session.execute("(+ 20 22)");
            expect(good.ok, good.error).toBe(true);
            expect(good.value).toContain("42");
        }
        finally {
            session.kill();
        }
    });
    it("RF-LP-50: *agent-state* survives a fresh SBCL process through canonical JSON snapshots", async () => {
        const root = mkdtempSync(join(tmpdir(), "polyrepl-sbcl-snapshot-"));
        try {
            let session = getSbclSession(root);
            const set = await session.execute('(state-set "cross_process" "lisp-snapshot")');
            expect(set.ok, set.error).toBe(true);
            session.kill();
            resetSbclSessionsForTests();
            session = getSbclSession(root);
            const read = await session.execute('(state-get "cross_process")');
            expect(read.ok, read.error).toBe(true);
            expect(read.value).toContain("lisp-snapshot");
        }
        finally {
            resetSbclSessionsForTests();
            rmSync(root, { recursive: true, force: true });
        }
    });
    it("RF-LP-49: timeout kills a blocked child and the session recovers", async () => {
        const session = getSbclSession("scenario-sbcl-timeout");
        try {
            expect((await session.execute("(+ 1 1)")).ok).toBe(true); // finish boot before timing
            const timed = await session.execute("(sleep 0.5)", 40);
            expect(timed.ok).toBe(false);
            expect(timed.error).toContain("timeout");
            const recovered = await session.execute("(+ 20 22)", 15_000);
            expect(recovered.ok, recovered.error).toBe(true);
            expect(recovered.value).toContain("42");
        }
        finally {
            session.kill();
        }
    });
});
describe("cross-backend AGENT_STATE interoperability (RF-XLANG-01)", () => {
    it("recovers corrupt JSON and merges Julia and SBCL keys across fresh processes", async () => {
        const root = mkdtempSync(join(tmpdir(), "polyrepl-xlang-state-"));
        try {
            const sharedPath = join(root, ".agent", "snapshots", "agent_state.json");
            mkdirSync(join(root, ".agent", "snapshots"), { recursive: true });
            writeFileSync(sharedPath, '{ "corrupt": ', "utf8");
            let julia = getJuliaSession(root);
            const juliaSet = await julia.execute('AGENT_STATE["from_julia"] = "julia-value"');
            expect(juliaSet.ok, juliaSet.error).toBe(true);
            expect(JSON.parse(readFileSync(sharedPath, "utf8"))).toMatchObject({ from_julia: "julia-value" });
            // JSON-safe persistence omits functions without making an otherwise successful turn fail.
            const nonJson = await julia.execute('AGENT_STATE["discard_function"] = x -> x');
            expect(nonJson.ok, nonJson.error).toBe(true);
            julia.kill();
            resetJuliaSessionsForTests();
            let lisp = getSbclSession(root);
            const juliaRead = await lisp.execute('(state-get "from_julia")');
            expect(juliaRead.ok, juliaRead.error).toBe(true);
            expect(juliaRead.value).toContain("julia-value");
            const lispSet = await lisp.execute('(state-set "from_lisp" "lisp-value")');
            expect(lispSet.ok, lispSet.error).toBe(true);
            lisp.kill();
            resetSbclSessionsForTests();
            julia = getJuliaSession(root);
            const lispRead = await julia.execute('AGENT_STATE["from_lisp"]');
            expect(lispRead.ok, lispRead.error).toBe(true);
            expect(lispRead.value).toContain("lisp-value");
            const discarded = await julia.execute('haskey(AGENT_STATE, "discard_function")');
            expect(discarded.ok, discarded.error).toBe(true);
            expect(discarded.value).toBe("false");
        }
        finally {
            resetJuliaSessionsForTests();
            resetSbclSessionsForTests();
            rmSync(root, { recursive: true, force: true });
        }
    });
});
