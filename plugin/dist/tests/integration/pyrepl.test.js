// RF-79..RF-86, RF-92 / RNF-24/25/28 (M3b, plan 7): REAL ipykernel integration.
// One kernel per file (beforeAll boot, afterAll dispose — RNF-26); kernel boot
// is a documented @slow deviation (<=3s); post-boot turns <100ms.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PythonBackend } from "../../src/repl/backend-python.js";
import { ReplSession } from "../../src/repl/session.js";
// RNF-26 hermetic CI: refuse python downloads during discovery (installed
// uv pythons 3.13/3.12/3.11 satisfy the pinned requirements — see plan §3.2).
process.env.PYREPL_UV_NO_DOWNLOAD ||= "1";
describe("pyrepl real Jupyter kernel (RF-79..86, RF-92)", () => {
    let dir;
    let session;
    let backend;
    beforeAll(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyrepl-"));
        backend = new PythonBackend();
        // Real discovery: PYREPL_PYTHON override, else uv-managed, else system.
        // The fake bridge is never used here — this is the real-spawn path (RF-80).
        session = new ReplSession(dir, backend);
        await session.start();
    }, 90_000);
    afterAll(() => {
        session?.kill();
        if (dir)
            fs.rmSync(dir, { recursive: true, force: true });
    });
    it("RF-80: session boots a live ipykernel and the bridge reports versions", async () => {
        expect(session.pyBoot).not.toBeNull();
        expect(session.pyBoot.ipykernel).toMatch(/^\d+\.\d+\.\d+$/);
        expect(session.pyBoot.py).toMatch(/^3\.(1[1-9]|[2-9])\./);
    });
    it("RF-84: stdout/stderr interleaving preserves stream order across one turn", async () => {
        const r = await session.execute("import sys\nsys.stdout.write('first\\n'); sys.stdout.flush()\nsys.stderr.write('warn\\n'); sys.stderr.flush()\nprint('third')", { timeoutMs: 30_000 });
        expect(r.ok).toBe(true);
        expect(r.output).toBe("first\nwarn\nthird\n");
    });
    it("RF-82: state persists across turns in the same kernel process", async () => {
        const a = await session.execute("AGENT_STATE['counter'] = AGENT_STATE.get('counter', 0) + 1\nprint(AGENT_STATE['counter'])", { timeoutMs: 15_000 });
        expect(a.ok).toBe(true);
        expect(a.output.trim()).toBe("1");
        const b = await session.execute("print(AGENT_STATE['counter'])", { timeoutMs: 15_000 });
        expect(b.ok).toBe(true);
        expect(b.output.trim()).toBe("1");
    });
    it("RF-82: persistSnapshot writes the native repr snapshot and key report", async () => {
        await session.execute("AGENT_STATE['persist_probe'] = 'p1'", { timeoutMs: 15_000 });
        const snap = await session.persistSnapshot({ timeoutMs: 60_000 });
        expect(snap.path.endsWith("agent_state.py")).toBe(true);
        expect(snap.keyCount).toBeGreaterThan(0);
        expect(fs.existsSync(snap.path)).toBe(true);
        const content = fs.readFileSync(snap.path, "utf8");
        expect(content).toContain("AGENT_STATE");
        expect(content).toContain("persist_probe");
    });
    it("RF-85: runtime exception surfaces native traceback with [RUNTIME]", async () => {
        const r = await session.execute("raise ValueError('boom')", { timeoutMs: 15_000 });
        expect(r.ok).toBe(false);
        expect(r.output).toContain("[RUNTIME]");
        expect(r.output).toContain("ValueError");
        expect(r.output).toContain("boom");
    });
    it("RF-85: syntax exception classifies [SYNTAX]", async () => {
        const r = await session.execute("def broken(:\n    pass", { timeoutMs: 15_000 });
        expect(r.ok).toBe(false);
        expect(r.output).toContain("[SYNTAX]");
    });
    it("RNF-25: kernel process isolation — sanitized env, project-root cwd", async () => {
        const r = await session.execute("import os\nprint(os.environ.get('PYTHONNOUSERSITE'))\nprint('PYTHONPATH' in os.environ)\nprint(os.getcwd())", { timeoutMs: 15_000 });
        expect(r.ok).toBe(true);
        const lines = r.output.split("\n");
        expect(lines[0]).toBe("1");
        expect(lines[1]).toBe("False");
        expect(lines[2]).toBe(dir);
    });
    it("RF-92: connection file enforced hmac-sha256 signing with a non-empty key", async () => {
        const connFile = session.pyBoot.conn;
        expect(fs.existsSync(connFile)).toBe(true);
        const conn = JSON.parse(fs.readFileSync(connFile, "utf8"));
        expect(conn.signature_scheme).toBe("hmac-sha256");
        expect(conn.key.length).toBeGreaterThanOrEqual(32);
        // mode 0600: owner-only read/write
        const mode = fs.statSync(connFile).mode & 0o777;
        expect(mode).toBe(0o600);
    });
    it("RF-86: kernel crash mid-turn auto-respawns with state restore and a notice", async () => {
        await session.execute("AGENT_STATE['crash_probe'] = 'survives'", { timeoutMs: 15_000 });
        await session.persistSnapshot({ timeoutMs: 60_000 });
        // Kill the kernel process itself (bridge survives and reports the death).
        await session.backend.killKernelForTest(session);
        const r = await session.execute("print('after-crash')", { timeoutMs: 30_000 });
        // The turn that raced the crash may fail; the NEXT turn must work with state restored.
        const probe = await session.execute("print(AGENT_STATE.get('crash_probe', 'LOST'))", { timeoutMs: 15_000 });
        expect(probe.ok).toBe(true);
        expect(probe.output).toContain("survives");
        expect(r.output).toMatch(/kernel restarted|kernel died/i);
    }, 120_000);
    it("RNF-28/RF-89-ish: no sentinel text leaks into user output", async () => {
        const r = await session.execute("print('clean')", { timeoutMs: 15_000 });
        expect(r.ok).toBe(true);
        expect(r.output).not.toContain("<<PYREPL:");
        expect(r.output.trim()).toBe("clean");
    });
});
