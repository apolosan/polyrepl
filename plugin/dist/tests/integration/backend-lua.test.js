// RF-78 (M3a): the session constructed with an EXPLICIT backend must behave
// identically (BC-6) — the backend seam is the refactor's observable contract.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LuaBackend } from "../../src/repl/backend-lua.js";
import { ReplSession } from "../../src/repl/session.js";
describe("ReplSession with explicit LuaBackend (RF-78/BC-6)", () => {
    let dir;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-bck-"));
    });
    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });
    it("RF-78: session accepts the injected backend and uses its preamble + snapshot sink", async () => {
        const backend = new LuaBackend();
        const session = new ReplSession(dir, backend);
        // The seam: the session must expose the very backend instance it runs on.
        expect(session.backend).toBe(backend);
        await session.start();
        const r = await session.execute('AGENT_STATE.seam_probe = "m3a"; print("seam-ok")', { timeoutMs: 10_000 });
        expect(r.ok).toBe(true);
        expect(r.output).toContain("seam-ok");
        const snap = await session.persistSnapshot({ timeoutMs: 10_000 });
        expect(snap.path).toBe(path.join(dir, ".agent", "snapshots", "agent_state.lua"));
        expect(snap.keyCount).toBeGreaterThan(0);
        session.kill();
    });
    it("RF-95: Lua can restore shared JSON state even when its native snapshot is absent", async () => {
        const sharedPath = path.join(dir, ".agent", "snapshots", "agent_state.json");
        fs.mkdirSync(path.dirname(sharedPath), { recursive: true });
        fs.writeFileSync(sharedPath, JSON.stringify({ from_python: "shared-value", same: "shared-old" }), "utf8");
        const session = await ReplSession.start({ projectRoot: dir });
        const restored = await session.execute("return AGENT_STATE.from_python", { timeoutMs: 10_000 });
        if (!restored.ok)
            throw new Error(restored.error);
        expect(restored.returns).toContain("shared-value");
        await session.execute('AGENT_STATE.same = "lua-new"', { timeoutMs: 10_000 });
        await session.persistSnapshot({ timeoutMs: 10_000 });
        const merged = JSON.parse(fs.readFileSync(sharedPath, "utf8"));
        expect(merged).toMatchObject({ from_python: "shared-value", same: "lua-new" });
        session.kill();
    });
    it("RF-95: Lua writer quotes shared paths and reclaims stale locks", async () => {
        const quotedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lua' shared state-"));
        let session;
        try {
            const sharedPath = path.join(quotedRoot, ".agent", "snapshots", "agent_state.json");
            fs.mkdirSync(path.dirname(sharedPath), { recursive: true });
            fs.writeFileSync(sharedPath, JSON.stringify({ from_js: "quoted-path" }), "utf8");
            const lockPath = sharedPath + ".lock";
            fs.mkdirSync(lockPath);
            const staleTime = new Date(Date.now() - 5 * 60_000);
            fs.utimesSync(lockPath, staleTime, staleTime);
            session = await ReplSession.start({ projectRoot: quotedRoot });
            const probe = await session.execute("return AGENT_STATE.from_js", { timeoutMs: 10_000 });
            if (!probe.ok)
                throw new Error(probe.error);
            expect(probe.returns).toContain("quoted-path");
            await session.execute('AGENT_STATE.from_lua = "saved"', { timeoutMs: 10_000 });
            await session.persistSnapshot({ timeoutMs: 10_000 });
            const merged = JSON.parse(fs.readFileSync(sharedPath, "utf8"));
            expect(merged).toMatchObject({ from_js: "quoted-path", from_lua: "saved" });
            expect(fs.existsSync(lockPath)).toBe(false);
        }
        finally {
            session?.kill();
            fs.rmSync(quotedRoot, { recursive: true, force: true });
        }
    });
    it("RF-03/BC-6: a value set through the backend-driven session survives crash + auto-respawn restore", async () => {
        const session = await ReplSession.start({ projectRoot: dir });
        await session.execute("AGENT_STATE.seam = 42", { timeoutMs: 10_000 });
        await session.persistSnapshot({ timeoutMs: 10_000 });
        session.simulateCrash();
        const r = await session.execute("return AGENT_STATE.seam", { timeoutMs: 10_000 });
        if (!r.ok)
            throw new Error(r.error);
        expect(r.returns).toContain("42");
        session.kill();
    });
});
