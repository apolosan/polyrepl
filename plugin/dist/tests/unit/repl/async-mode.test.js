// tests/unit/repl/async-mode.test.ts
// RF-ASYNC-01..RF-ASYNC-09 — PLAN_ASYNC_MODE Phase 4 host wiring: the `/polyrepl async`
// flag, the 40 s synchronous window, the request drain (kill / test.run), the [QUEUE]
// view and the hybrid push. Everything runs against a REAL JobManager writing a REAL
// ledger in a tmpdir; the only seam replaced is the pi push host (an external system).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { JobManager } from "../../../src/repl/jobs.js";
import { ASYNC_MODE_KEY, SYNC_WINDOW_MS, drainJobRequests, isTurnPromoted, parseAsyncToggle, pushFinishedJobs, queueView, raceSyncWindow, recallAsyncMode, rememberAsyncMode, setJobPushHost, } from "../../../src/repl/async-mode.js";
import { findTestExecutorCall } from "../../../src/repl/test-guard.js";
import { buildEnvelope, insertQueueSection } from "../../../src/repl/envelope.js";
let root = "";
let managers = [];
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-async-mode-"));
    managers = [];
});
afterEach(async () => {
    for (const m of managers)
        await m.dispose();
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function mgr(extra = {}) {
    const m = new JobManager({ root, killGraceMs: 50, logger: { warn() { } }, ...extra });
    managers.push(m);
    return m;
}
function later(ms, value) {
    return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}
function result(text, ok = true) {
    return { content: [{ type: "text", text }], details: { ok } };
}
function statePath() {
    return path.join(root, ".agent", "polyrepl-state.json");
}
function request(payload) {
    const dir = path.join(root, ".agent", "jobs", "requests");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(file, typeof payload === "string" ? payload : JSON.stringify(payload));
    return file;
}
async function until(cond, ms = 5000) {
    const deadline = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > deadline)
            throw new Error("condition not reached");
        await new Promise((r) => setTimeout(r, 20));
    }
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
describe("RF-ASYNC-01: /polyrepl async flag is persisted and starts OFF", () => {
    it("RF-ASYNC-01: absent file, absent key and non-boolean values all read as OFF", () => {
        expect(recallAsyncMode(root)).toBe(false);
        for (const value of [null, "true", 1, {}]) {
            fs.mkdirSync(path.dirname(statePath()), { recursive: true });
            fs.writeFileSync(statePath(), JSON.stringify({ [ASYNC_MODE_KEY]: value }));
            expect(recallAsyncMode(root)).toBe(false);
        }
        fs.writeFileSync(statePath(), "{not json");
        expect(recallAsyncMode(root)).toBe(false);
    });
    it("RF-ASYNC-01: on/off round-trips and preserves sibling state keys", () => {
        fs.mkdirSync(path.dirname(statePath()), { recursive: true });
        fs.writeFileSync(statePath(), JSON.stringify({ __polyrepl_language__: "lua" }));
        rememberAsyncMode(true, root);
        expect(recallAsyncMode(root)).toBe(true);
        rememberAsyncMode(false, root);
        expect(recallAsyncMode(root)).toBe(false);
        expect(JSON.parse(fs.readFileSync(statePath(), "utf8")).__polyrepl_language__).toBe("lua");
    });
    it("RF-ASYNC-01: parser recognises only the async subdomain", () => {
        expect(parseAsyncToggle("async")).toEqual({ kind: "async", state: "status" });
        expect(parseAsyncToggle("  ASYNC On ")).toEqual({ kind: "async", state: "on" });
        expect(parseAsyncToggle("async off")).toEqual({ kind: "async", state: "off" });
        expect(parseAsyncToggle("async maybe")).toEqual({ kind: "async", state: "invalid" });
        expect(parseAsyncToggle("async on now")).toEqual({ kind: "async", state: "invalid" });
        for (const other of ["", "asyncx on", "lua on", "reflection off"]) {
            expect(parseAsyncToggle(other)).toEqual({ kind: "none" });
        }
    });
});
describe("RF-ASYNC-02: a turn that ends inside the window stays synchronous", () => {
    it("RF-ASYNC-02: the shipped window is 40 s", () => {
        expect(SYNC_WINDOW_MS).toBe(40_000);
    });
    it("RF-ASYNC-02: fast turn returns its own value and leaves the ledger empty", async () => {
        const m = mgr();
        const out = await raceSyncWindow(m, () => later(5, result("fast")), { windowMs: 200 });
        expect(out).toEqual({ promoted: false, value: result("fast") });
        expect(m.list()).toEqual([]);
        expect(fs.existsSync(path.join(root, ".agent", "jobs", "J1"))).toBe(false);
    });
    it("RF-ASYNC-02: a turn that throws inside the window rethrows unchanged", async () => {
        const m = mgr();
        const boom = new Error("boom inside window");
        await expect(raceSyncWindow(m, () => Promise.reject(boom), { windowMs: 200 })).rejects.toBe(boom);
        expect(m.list()).toEqual([]);
    });
});
describe("RF-ASYNC-03: a turn that crosses the window becomes a job", () => {
    it("RF-ASYNC-03: promotion returns a running task job and the result lands in the ledger", async () => {
        const m = mgr();
        let release;
        const gate = new Promise((r) => { release = r; });
        const out = await raceSyncWindow(m, async () => { await gate; return result("slow output"); }, { windowMs: 30 });
        expect(out.promoted).toBe(true);
        if (!out.promoted)
            throw new Error("unreachable");
        expect(out.job).toMatchObject({ id: "J1", kind: "task", status: "running" });
        release();
        await until(() => m.get("J1")?.status !== "running");
        expect(m.get("J1")).toMatchObject({ status: "done", exitCode: 0 });
        expect(fs.readFileSync(path.join(root, ".agent", "jobs", "J1", "out.log"), "utf8")).toContain("slow output");
    });
    it("RF-ASYNC-03: a promoted turn reporting ok:false ends as failed with exit 1", async () => {
        const m = mgr();
        const out = await raceSyncWindow(m, () => later(80, result("bad", false)), { windowMs: 20 });
        expect(out.promoted).toBe(true);
        await until(() => m.get("J1")?.status !== "running");
        expect(m.get("J1")).toMatchObject({ status: "failed", exitCode: 1 });
    });
    it("RF-ASYNC-03: a promoted turn that throws ends failed and keeps the message", async () => {
        const m = mgr();
        await raceSyncWindow(m, async () => { await later(80, 0); throw new Error("late crash xyz"); }, { windowMs: 20 });
        await until(() => m.get("J1")?.status !== "running");
        expect(m.get("J1")?.status).toBe("failed");
        expect(fs.readFileSync(path.join(root, ".agent", "jobs", "J1", "out.log"), "utf8")).toContain("late crash xyz");
    });
    it("RF-ASYNC-03: the job budget is the turn timeout, clamped to 30 min", async () => {
        const m = mgr();
        const a = await raceSyncWindow(m, () => later(200, result("a")), { windowMs: 10, timeoutMs: 120_000 });
        const b = await raceSyncWindow(m, () => later(200, result("b")), { windowMs: 10, timeoutMs: 99_000_000 });
        if (!a.promoted || !b.promoted)
            throw new Error("unreachable");
        expect(a.job.timeoutMs).toBe(120_000);
        expect(b.job.timeoutMs).toBe(1_800_000);
    });
});
describe("RF-ASYNC-04: promotion is visible to the turn's own async context only", () => {
    it("RF-ASYNC-04: isTurnPromoted flips inside the running turn after the window, never outside", async () => {
        const m = mgr();
        const seen = [];
        await raceSyncWindow(m, async () => {
            seen.push(isTurnPromoted());
            await later(80, 0);
            seen.push(isTurnPromoted());
            return result("x");
        }, { windowMs: 20 });
        expect(isTurnPromoted()).toBe(false);
        await until(() => seen.length === 2);
        expect(seen).toEqual([false, true]);
    });
    it("RF-ASYNC-04: a concurrent synchronous turn is not marked promoted", async () => {
        const m = mgr();
        await raceSyncWindow(m, () => later(150, result("slow")), { windowMs: 10 });
        let flag = null;
        await raceSyncWindow(m, async () => { flag = isTurnPromoted(); return result("quick"); }, { windowMs: 500 });
        expect(flag).toBe(false);
    });
});
describe("RF-ASYNC-05: the queue stays bounded at 3 and evicts the oldest non-test", () => {
    it("RF-ASYNC-05: a 4th promotion evicts J1; J1's late result never resurrects it", async () => {
        const m = mgr();
        const gates = [];
        for (let i = 0; i < 4; i += 1) {
            const gate = new Promise((r) => gates.push(r));
            await raceSyncWindow(m, async () => { await gate; return result(`late-${i}`); }, { windowMs: 10 });
        }
        expect(m.get("J1")?.status).toBe("evicted");
        expect(m.running().map((r) => r.id)).toEqual(["J2", "J3", "J4"]);
        gates[0]();
        await later(50, 0);
        expect(m.get("J1")?.status).toBe("evicted");
        const log = path.join(root, ".agent", "jobs", "J1", "out.log");
        expect(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "").not.toContain("late-0");
        for (const g of gates.slice(1))
            g();
    });
});
describe("RF-ASYNC-06: host drains helper requests after the turn", () => {
    it("RF-ASYNC-06: test request runs the command in its own process group and records the exit", async () => {
        const m = mgr();
        request({ op: "test", command: "echo tests-ok-123; exit 3", revision: "r1" });
        const notes = await drainJobRequests(m, root);
        expect(notes).toEqual([expect.stringContaining("J1")]);
        expect(m.get("J1")).toMatchObject({ kind: "test", command: "echo tests-ok-123; exit 3", revision: "r1" });
        await until(() => m.get("J1")?.status !== "running");
        expect(m.get("J1")).toMatchObject({ status: "failed", exitCode: 3 });
        expect(fs.readFileSync(path.join(root, ".agent", "jobs", "J1", "out.log"), "utf8")).toContain("tests-ok-123");
        expect(fs.readdirSync(path.join(root, ".agent", "jobs", "requests"))).toEqual([]);
    });
    it("RF-ASYNC-06: identical test while one runs joins it; a different one is refused with the running id", async () => {
        const m = mgr();
        request({ op: "test", command: "sleep 5", revision: "r1" });
        await drainJobRequests(m, root);
        request({ op: "test", command: "sleep 5", revision: "r1" });
        const joined = await drainJobRequests(m, root);
        request({ op: "test", command: "sleep 6", revision: "r1" });
        const refused = await drainJobRequests(m, root);
        expect(m.list().filter((r) => r.kind === "test")).toHaveLength(1);
        expect(joined[0]).toContain("J1");
        expect(refused[0]).toMatch(/J1/);
        expect(refused[0]).toMatch(/busy|refused/i);
    });
    it("RF-ASYNC-06: kill request terminates the test's whole process group", async () => {
        const m = mgr();
        request({ op: "test", command: "sleep 30 & sleep 30; wait", revision: null });
        await drainJobRequests(m, root);
        const pid = m.get("J1").pid;
        expect(alive(pid)).toBe(true);
        request({ op: "kill", id: "J1" });
        await drainJobRequests(m, root);
        expect(m.get("J1")?.status).toBe("killed");
        await until(() => !alive(pid));
    });
    it("RF-ASYNC-06: malformed, unknown-op and traversal requests are discarded without side effects", async () => {
        const m = mgr();
        const victim = path.join(root, "victim.txt");
        fs.writeFileSync(victim, "keep");
        request("{not json");
        request({ op: "rm", id: "J1" });
        request({ op: "kill", id: "../../victim.txt" });
        request({ op: "test", command: "" });
        request({ op: "test", command: 42 });
        const notes = await drainJobRequests(m, root);
        expect(notes).toHaveLength(5);
        for (const n of notes)
            expect(n).toMatch(/ignored/i);
        expect(m.list()).toEqual([]);
        expect(fs.readFileSync(victim, "utf8")).toBe("keep");
        expect(fs.readdirSync(path.join(root, ".agent", "jobs", "requests"))).toEqual([]);
    });
    it("RF-ASYNC-06: temp files still being written are left for the next drain", async () => {
        const m = mgr();
        const dir = path.join(root, ".agent", "jobs", "requests");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, ".partial.json.tmp"), "{");
        expect(await drainJobRequests(m, root)).toEqual([]);
        expect(fs.readdirSync(dir)).toEqual([".partial.json.tmp"]);
    });
    it("RF-ASYNC-06: no request directory is a no-op", async () => {
        expect(await drainJobRequests(mgr(), root)).toEqual([]);
    });
});
describe("RF-ASYNC-07: [QUEUE] view reflects the ledger and the ack sentinel", () => {
    it("RF-ASYNC-07: running, test lane and unacked completions are reported; ack sentinel retires one", async () => {
        const m = mgr();
        const task = await m.admit({ kind: "task" });
        const done = await m.admit({ kind: "task" });
        const test = await m.admit({ kind: "test", command: "t", revision: "r" });
        if (!task.accepted || !done.accepted || !test.accepted)
            throw new Error("unreachable");
        await m.complete(done.job.id, { exitCode: 0 });
        expect(await queueView(m)).toEqual({
            running: [task.job.id, test.job.id],
            test: test.job.id,
            completed: [{ id: done.job.id, status: "done", acked: false }],
        });
        fs.writeFileSync(path.join(m.ledgerPath(done.job.id), "acked"), "");
        const view = await queueView(m);
        expect(view.completed).toEqual([]);
        expect(m.get(done.job.id)?.acked).toBe(true);
    });
    it("RF-ASYNC-07: an ack sentinel on a running job is ignored", async () => {
        const m = mgr();
        const job = await m.admit({ kind: "task" });
        if (!job.accepted)
            throw new Error("unreachable");
        fs.mkdirSync(m.ledgerPath(job.job.id), { recursive: true });
        fs.writeFileSync(path.join(m.ledgerPath(job.job.id), "acked"), "");
        await queueView(m);
        expect(m.get(job.job.id)?.acked).toBe(false);
    });
});
describe("RF-ASYNC-07: host-side [QUEUE] insertion equals the envelope renderer", () => {
    const base = {
        env: { lua: "Lua 5.5.1", rep: "/r", polyrepl: "0.29.3" },
        stateKeys: ["a"],
        agentVersion: 1,
        input: "print(1)",
        output: "1",
    };
    it("RF-ASYNC-07: insertQueueSection(buildEnvelope(x)) === buildEnvelope({...x, queue}) for several queues", () => {
        const queues = [
            {},
            { running: ["J1", "J2"], test: "J2" },
            { running: [], completed: [{ id: "J3", status: "failed" }], notes: ["test.run started J4"] },
        ];
        for (const queue of queues) {
            expect(insertQueueSection(buildEnvelope(base), queue)).toBe(buildEnvelope({ ...base, queue }));
        }
    });
    it("RF-ASYNC-07: an envelope without [STATE] still gets [QUEUE] before [END]; text without [END] gets it appended", () => {
        const noState = "## [OUTPUT]\n```text\nx\n```\n\n## [END]\n";
        const out = insertQueueSection(noState, {});
        expect(out.indexOf("## [QUEUE]")).toBeGreaterThan(out.indexOf("## [OUTPUT]"));
        expect(out.indexOf("## [QUEUE]")).toBeLessThan(out.indexOf("## [END]"));
        expect(insertQueueSection("plain error", {})).toMatch(/^plain error\n\n## \[QUEUE\]/);
    });
});
describe("RF-ASYNC-08: hybrid push — at most once per job, never over a pending turn", () => {
    function host(pending = false) {
        const sent = [];
        return {
            sent,
            api: {
                sendMessage: (msg, opts) => {
                    sent.push({ content: msg.content, ...opts });
                },
                hasPendingMessages: () => pending,
            },
        };
    }
    it("RF-ASYNC-08: a finished test wakes the agent once; the notified flag survives a reload", async () => {
        const m = mgr();
        const t = await m.admit({ kind: "test", command: "c", revision: "r" });
        if (!t.accepted)
            throw new Error("unreachable");
        await m.complete(t.job.id, { exitCode: 0 });
        const h = host();
        await pushFinishedJobs(m, h.api);
        await pushFinishedJobs(m, h.api);
        expect(h.sent).toHaveLength(1);
        expect(h.sent[0]).toMatchObject({ deliverAs: "followUp", triggerTurn: true });
        expect(h.sent[0].content).toContain(t.job.id);
        const reloaded = mgr();
        expect(reloaded.get(t.job.id)?.notified).toBe(true);
        await pushFinishedJobs(reloaded, h.api);
        expect(h.sent).toHaveLength(1);
    });
    it("RF-ASYNC-08: a finished task rides the next turn without triggering one", async () => {
        const m = mgr();
        const t = await m.admit({ kind: "task" });
        if (!t.accepted)
            throw new Error("unreachable");
        await m.fail(t.job.id, { message: "x" });
        const h = host();
        await pushFinishedJobs(m, h.api);
        expect(h.sent).toEqual([expect.objectContaining({ deliverAs: "nextTurn", triggerTurn: false })]);
    });
    it("RF-ASYNC-08: pending messages suppress the push and leave the job un-notified", async () => {
        const m = mgr();
        const t = await m.admit({ kind: "test", command: "c", revision: "r" });
        if (!t.accepted)
            throw new Error("unreachable");
        await m.complete(t.job.id, { exitCode: 0 });
        const h = host(true);
        await pushFinishedJobs(m, h.api);
        expect(h.sent).toEqual([]);
        expect(m.get(t.job.id)?.notified).toBe(false);
    });
    it("RF-ASYNC-08: a throwing sendMessage never loses the ledger and is not retried", async () => {
        const m = mgr();
        const t = await m.admit({ kind: "test", command: "c", revision: "r" });
        if (!t.accepted)
            throw new Error("unreachable");
        await m.complete(t.job.id, { exitCode: 0 });
        let calls = 0;
        const api = { sendMessage: () => { calls += 1; throw new Error("pi down"); }, hasPendingMessages: () => false };
        await expect(pushFinishedJobs(m, api)).resolves.toBeUndefined();
        await pushFinishedJobs(m, api);
        expect(calls).toBe(1);
        expect(m.get(t.job.id)).toMatchObject({ status: "done", notified: true });
    });
    it("RF-ASYNC-08: a promoted turn pushes by itself when it settles; unknown pending state means no push", async () => {
        const m = mgr();
        const sent = [];
        let pendingKnown = false;
        setJobPushHost({
            sendMessage: (_msg, opts) => { sent.push(opts); },
            hasPendingMessages: () => (pendingKnown ? false : null),
        });
        try {
            await raceSyncWindow(m, () => later(60, result("bg")), { windowMs: 10 });
            await until(() => m.get("J1")?.status === "done");
            await later(30, 0);
            expect(sent).toEqual([]);
            expect(m.get("J1")?.notified).toBe(false);
            pendingKnown = true;
            await raceSyncWindow(m, () => later(60, result("bg2")), { windowMs: 10 });
            await until(() => m.get("J2")?.status === "done");
            await until(() => sent.length === 2);
            expect(sent.map((s) => s.deliverAs)).toEqual(["nextTurn", "nextTurn"]);
        }
        finally {
            setJobPushHost(null);
        }
    });
    it("RF-ASYNC-08: running jobs are never pushed", async () => {
        const m = mgr();
        await m.admit({ kind: "test", command: "c", revision: "r" });
        const h = host();
        await pushFinishedJobs(m, h.api);
        expect(h.sent).toEqual([]);
    });
});
describe("RF-ASYNC-09: the test-runner guard names what it caught", () => {
    it("RF-ASYNC-09: findTestExecutorCall returns the matched invocation, null for safe code", () => {
        expect(findTestExecutorCall("await $`bunx vitest run tests/unit`")).toMatch(/vitest run/);
        expect(findTestExecutorCall("pytest -q")).toMatch(/pytest/);
        expect(findTestExecutorCall("helpers.test.run('bunx vitest run')")).toBeNull();
        expect(findTestExecutorCall("console.log('vitest run')")).toBeNull();
    });
});
describe("RNF-ASYNC-01: the drain is cheap when idle", () => {
    it("RNF-ASYNC-01: 200 idle drains + views complete in under 200 ms", async () => {
        const m = mgr();
        const records = [];
        const start = performance.now();
        for (let i = 0; i < 200; i += 1) {
            await drainJobRequests(m, root);
            records.push(...(await queueView(m)).completed);
        }
        expect(performance.now() - start).toBeLessThan(200);
        expect(records).toEqual([]);
    });
});
