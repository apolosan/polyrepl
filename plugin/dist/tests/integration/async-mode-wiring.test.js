// tests/integration/async-mode-wiring.test.ts
// RF-ASYNC-10..RF-ASYNC-15 — PLAN_ASYNC_MODE Phase 4 end to end through the REAL
// consolidated polyrepl tool and the REAL /polyrepl command handler. Backends are
// real interpreters (Node bridge, bash, Lua); the window is shortened through
// POLYREPL_SYNC_WINDOW_MS so the suite does not wait 20 s per case.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { polyreplTool, rememberLanguage } from "../../src/tools/polyrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
import { ReplSession } from "../../src/repl/session.js";
import { jobManagerFor, raceSyncWindow, recallAsyncMode, rememberAsyncMode, resetJobManagersForTests, } from "../../src/repl/async-mode.js";
let root = "";
const roots = [];
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-async-wiring-"));
    roots.push(root);
    useReplScriptMode(root);
    process.env.POLYREPL_SYNC_WINDOW_MS = "3000";
});
afterEach(async () => {
    delete process.env.POLYREPL_SYNC_WINDOW_MS;
    await resetJobManagersForTests();
});
afterAll(() => {
    killAllJsReplForTests();
    resetShellSessionsForTests();
    for (const r of roots)
        fs.rmSync(r, { recursive: true, force: true });
});
async function run(code) {
    const start = Date.now();
    const r = await polyreplTool.execute("async-1", { code, timeout_ms: 60_000 }, undefined, undefined, { cwd: root });
    return { text: r.content.find((c) => c.type === "text")?.text ?? "", ms: Date.now() - start };
}
function section(text, label) {
    const at = text.indexOf(`## [${label}]`);
    if (at < 0)
        return "";
    const next = text.indexOf("\n## [", at + 1);
    return text.slice(at, next < 0 ? undefined : next);
}
async function until(cond, ms = 20_000) {
    const deadline = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > deadline)
            throw new Error("condition not reached");
        await new Promise((r) => setTimeout(r, 50));
    }
}
async function command(args) {
    const notify = vi.fn();
    let handler = async () => { };
    registerPolyreplCommand({
        registerCommand: (_n, def) => { handler = def.handler; },
        getActiveTools: () => ["polyrepl"],
        getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "builtin" } }],
        setActiveTools: vi.fn(),
    });
    await handler(args, { ui: { notify }, cwd: root });
    return notify.mock.calls.map((c) => c[0]).join("\n");
}
describe("RF-ASYNC-10: /polyrepl async on|off is the only switch", () => {
    it("RF-ASYNC-10: on, status, off and invalid usage; invalid never flips the flag", async () => {
        expect(await command("async")).toMatch(/async: off/);
        expect(await command("async on")).toMatch(/async: on/);
        expect(recallAsyncMode(root)).toBe(true);
        expect(await command("async sideways")).toMatch(/usage: \/polyrepl async on\|off/);
        expect(recallAsyncMode(root)).toBe(true);
        expect(await command("async off")).toMatch(/async: off/);
        expect(recallAsyncMode(root)).toBe(false);
    });
    it("RF-ASYNC-10: the bare /polyrepl menu advertises the async subdomain", async () => {
        expect(await command("")).toContain("async on|off");
    });
});
// @slow: real Node bridge.
describe("RF-ASYNC-11: async OFF keeps every turn synchronous and the envelope unchanged", () => {
    it("RF-ASYNC-11: a turn longer than the window still returns its own output, no [QUEUE], no ledger", async () => {
        rememberLanguage("js", root);
        const r = await run("await new Promise((r) => setTimeout(r, 4000)); console.log('slow-sync-done')");
        expect(r.text).toContain("slow-sync-done");
        expect(r.text).not.toContain("## [QUEUE]");
        expect(fs.existsSync(path.join(root, ".agent", "jobs"))).toBe(false);
    }, 60_000);
});
// @slow: real Node bridge.
describe("RF-ASYNC-12: async ON promotes a slow JS turn and frees the next one", () => {
    it("RF-ASYNC-12: promotion answers early, the next turn runs meanwhile, the job's late state never clobbers it", async () => {
        rememberLanguage("js", root);
        rememberAsyncMode(true, root);
        await run("AGENT_STATE.marker = 'before'");
        const slow = await run("AGENT_STATE.marker = 'job'; await new Promise((r) => setTimeout(r, 9000)); console.log('late-job-done')");
        expect(slow.ms).toBeLessThan(8000);
        expect(slow.text).toContain("J1");
        expect(section(slow.text, "QUEUE")).toMatch(/running: J1/);
        const next = await run("AGENT_STATE.marker = 'sync'; console.log('next-turn-ran')");
        expect(next.ms).toBeLessThan(6000);
        expect(next.text).toContain("next-turn-ran");
        expect(section(next.text, "QUEUE")).toMatch(/running: J1/);
        const jm = jobManagerFor(root);
        await until(() => jm.get("J1")?.status !== "running");
        expect(jm.get("J1")?.status).toBe("done");
        expect(fs.readFileSync(path.join(jm.ledgerPath("J1"), "out.log"), "utf8")).toContain("late-job-done");
        const shared = JSON.parse(fs.readFileSync(path.join(root, ".agent", "snapshots", "agent_state.json"), "utf8"));
        expect(shared.marker).toBe("sync");
        const after = await run("console.log('after')");
        expect(section(after.text, "QUEUE")).toMatch(/completed: J1\(done\)/);
        await run("helpers.jobs.ack('J1')");
        const acked = await run("console.log('acked')");
        expect(section(acked.text, "QUEUE")).toMatch(/completed: none/);
    }, 90_000);
    it("RF-ASYNC-12: a raw test runner is refused with a message that teaches helpers.test.run", async () => {
        rememberLanguage("js", root);
        rememberAsyncMode(true, root);
        await expect(run("await $`bunx vitest run tests/unit`")).rejects.toThrow(/helpers\.test\.run/);
    }, 60_000);
});
// @slow: real Node bridge.
describe("RF-ASYNC-13: helper requests are drained at the end of the turn that wrote them", () => {
    it("RF-ASYNC-13: test.run shows its job in the SAME turn's [QUEUE] and finishes in the ledger", async () => {
        rememberLanguage("js", root);
        rememberAsyncMode(true, root);
        const r = await run("helpers.test.run('echo suite-green')");
        const queue = section(r.text, "QUEUE");
        expect(queue).toMatch(/test: J1/);
        expect(queue).toMatch(/test\.run started J1/);
        const jm = jobManagerFor(root);
        await until(() => jm.get("J1")?.status !== "running");
        expect(fs.readFileSync(path.join(jm.ledgerPath("J1"), "out.log"), "utf8")).toContain("suite-green");
    }, 60_000);
});
// @slow: real bash.
describe("RF-ASYNC-14: shell stays synchronous under async mode (its dump runs inside the turn)", () => {
    it("RF-ASYNC-14: a slow shell turn returns its own output, with [QUEUE] present and no job", async () => {
        rememberLanguage("shell", root);
        rememberAsyncMode(true, root);
        const r = await run("sleep 4; echo shell-sync-done");
        expect(r.text).toContain("shell-sync-done");
        expect(section(r.text, "QUEUE")).toMatch(/running: none/);
        expect(jobManagerFor(root).list()).toEqual([]);
    }, 60_000);
});
// @slow: real Lua interpreter.
describe("RF-ASYNC-15: a promoted turn never writes the shared AGENT_STATE snapshot", () => {
    it("RF-ASYNC-15: persistSnapshot inside a promoted turn rejects and leaves the snapshot bytes unchanged", async () => {
        const session = new ReplSession(root);
        try {
            await session.execute("AGENT_STATE.v = 'kept'", { timeoutMs: 10_000 });
            await session.persistSnapshot({ timeoutMs: 10_000 });
            const before = fs.readFileSync(session.snapshotPath, "utf8");
            const jm = jobManagerFor(root);
            let error = null;
            await raceSyncWindow(jm, async () => {
                await new Promise((r) => setTimeout(r, 150));
                await session.execute("AGENT_STATE.v = 'late'", { timeoutMs: 10_000 });
                try {
                    await session.persistSnapshot({ timeoutMs: 10_000 });
                }
                catch (e) {
                    error = e;
                }
                return { content: [], details: { ok: true } };
            }, { windowMs: 20 });
            await until(() => error !== null);
            expect(String(error)).toMatch(/promoted/);
            expect(fs.readFileSync(session.snapshotPath, "utf8")).toBe(before);
        }
        finally {
            session.kill();
        }
    }, 60_000);
});
