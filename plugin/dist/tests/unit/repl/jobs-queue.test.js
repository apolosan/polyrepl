// tests/unit/repl/jobs-queue.test.ts
// RF-3250..RF-3255, RF-3259 (policy half), RNF-3250 — async job admission queue.
//
// The queue is the bounded set of RUNNING jobs for one project root: at most
// `maxJobs` (3), of which at most `maxTests` (1) may be tests. Promotion is
// driven by a clock the host passes in, so every boundary is deterministic here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { DEFAULT_MAX_JOB_TIMEOUT_MS, DEFAULT_MAX_JOBS, JobManager, } from "../../../src/repl/jobs.js";
let root = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-queue-"));
});
afterEach(() => {
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
/** Records every signal; SIGKILL is modelled as "the group is gone". */
function recorder() {
    const calls = [];
    const alive = new Set();
    const startTimes = new Map();
    return {
        calls,
        alive,
        startTimes,
        signals: {
            signal(pid, sig) {
                calls.push({ pid, sig: String(sig) });
                if (sig === "SIGKILL")
                    alive.delete(Math.abs(pid));
            },
            isAlive: (pid) => alive.has(pid),
            startTime: (pid) => startTimes.get(pid) ?? null,
            groupOf: (pid) => (alive.has(pid) ? pid : null),
        },
    };
}
function manager(rec, opts = {}) {
    return new JobManager({
        root,
        signals: rec.signals,
        sleep: async () => { },
        ...opts,
    });
}
function ledgerDir(id) {
    return path.join(root, ".agent", "jobs", id);
}
function meta(id) {
    return JSON.parse(fs.readFileSync(path.join(ledgerDir(id), "meta.json"), "utf8"));
}
function runningIds(mgr) {
    return mgr.running().map((j) => j.id);
}
describe("RF-3250: the queue holds at most three jobs per project root", () => {
    it("RF-3250: three admissions are accepted without eviction", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const a = await mgr.admit({ kind: "task" });
        t += 5;
        const b = await mgr.admit({ kind: "task" });
        t += 5;
        const c = await mgr.admit({ kind: "task" });
        expect([a, b, c].every((r) => r.accepted)).toBe(true);
        expect(a.accepted && a.evicted).toEqual([]);
        expect(mgr.running()).toHaveLength(DEFAULT_MAX_JOBS);
        expect(rec.calls).toEqual([]);
    });
    it("RF-3250: the fourth admission evicts exactly one job and stays at the limit", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const first = await mgr.admit({ kind: "task", process: { pid: 4101, pgid: 4101 } });
        rec.alive.add(4101);
        t += 5;
        await mgr.admit({ kind: "task", process: { pid: 4102, pgid: 4102 } });
        rec.alive.add(4102);
        t += 5;
        await mgr.admit({ kind: "task", process: { pid: 4103, pgid: 4103 } });
        rec.alive.add(4103);
        t += 5;
        const fourth = await mgr.admit({ kind: "task" });
        expect(fourth.accepted).toBe(true);
        if (!fourth.accepted)
            throw new Error("unreachable");
        expect(fourth.evicted.map((j) => j.id)).toEqual([first.accepted ? first.job.id : ""]);
        expect(mgr.running()).toHaveLength(3);
        expect(mgr.get(first.accepted ? first.job.id : "")?.status).toBe("evicted");
    });
    it("RF-3250: the limit is per project root, not per process", async () => {
        const rec = recorder();
        const other = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-queue-other-"));
        const a = manager(rec);
        const b = new JobManager({ root: other, signals: rec.signals, sleep: async () => { } });
        try {
            for (let i = 0; i < 3; i += 1)
                await a.admit({ kind: "task" });
            const res = await b.admit({ kind: "task" });
            expect(res.accepted).toBe(true);
            if (!res.accepted)
                throw new Error("unreachable");
            expect(res.evicted).toEqual([]);
            expect(b.running()).toHaveLength(1);
            expect(a.running()).toHaveLength(3);
        }
        finally {
            rmrf(other, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
        }
    });
    it("RF-3250: a full queue of tests is refused instead of evicted (defensive branch)", async () => {
        // maxJobs = 1 is not the shipped configuration; it is the only way to reach
        // the "no non-test left to evict" branch, and it must fail closed.
        const rec = recorder();
        const mgr = manager(rec, { maxJobs: 1, maxTests: 1, now: () => 1_000_000 });
        await mgr.admit({ kind: "test", command: "vitest run a", revision: "r1" });
        const refused = await mgr.admit({ kind: "task" });
        expect(refused.accepted).toBe(false);
        if (refused.accepted)
            throw new Error("unreachable");
        expect(refused.reason).toBe("queue-full");
        expect(mgr.running()).toHaveLength(1);
        expect(rec.calls).toEqual([]);
    });
});
describe("RF-3251: at most one test job per queue", () => {
    it("RF-3251: a second test is refused and names the running test job", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const first = await mgr.admit({ kind: "test", command: "bun run vitest run tests/unit", revision: "abc" });
        if (!first.accepted)
            throw new Error("unreachable");
        const second = await mgr.admit({ kind: "test", command: "bun run vitest run tests/integration", revision: "abc" });
        expect(second.accepted).toBe(false);
        if (second.accepted)
            throw new Error("unreachable");
        expect(second.reason).toBe("test-slot-busy");
        expect(second.running?.id).toBe(first.job.id);
        expect(mgr.running()).toHaveLength(1);
        expect(rec.calls).toEqual([]);
    });
    it("RF-3251: a task may fill the remaining slots while a test runs", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const test = await mgr.admit({ kind: "test", command: "vitest run", revision: "r1" });
        const t1 = await mgr.admit({ kind: "task" });
        const t2 = await mgr.admit({ kind: "task" });
        expect([test, t1, t2].every((r) => r.accepted)).toBe(true);
        expect(mgr.running().filter((j) => j.kind === "test")).toHaveLength(1);
        expect(mgr.running()).toHaveLength(3);
    });
    it("RF-3251: the test slot is released when the test job finishes", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const first = await mgr.admit({ kind: "test", command: "vitest run a", revision: "r1" });
        if (!first.accepted)
            throw new Error("unreachable");
        await mgr.complete(first.job.id, { exitCode: 0 });
        const second = await mgr.admit({ kind: "test", command: "vitest run b", revision: "r1" });
        expect(second.accepted).toBe(true);
    });
    it("RF-3251: two concurrent test admissions cannot both take the slot", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const [left, right] = await Promise.all([
            mgr.admit({ kind: "test", command: "vitest run left", revision: "r1" }),
            mgr.admit({ kind: "test", command: "vitest run right", revision: "r1" }),
        ]);
        const accepted = [left, right].filter((r) => r.accepted);
        const refused = [left, right].filter((r) => !r.accepted);
        expect(accepted).toHaveLength(1);
        expect(refused).toHaveLength(1);
        expect(manager(rec).running().filter((j) => j.kind === "test")).toHaveLength(1);
    });
});
describe("RF-3252: identical test admissions are idempotent", () => {
    it("RF-3252: the same command and revision returns the running job, not a second one", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const first = await mgr.admit({ kind: "test", command: "bun run vitest run", revision: "rev-7" });
        if (!first.accepted)
            throw new Error("unreachable");
        const again = await mgr.admit({ kind: "test", command: "bun run vitest run", revision: "rev-7" });
        expect(again.accepted).toBe(true);
        if (!again.accepted)
            throw new Error("unreachable");
        expect(again.deduped).toBe(true);
        expect(again.job.id).toBe(first.job.id);
        expect(again.evicted).toEqual([]);
        expect(fs.readdirSync(path.join(root, ".agent", "jobs"))).toEqual([first.job.id]);
        expect(rec.calls).toEqual([]);
    });
    it("RF-3252: a different revision is not the same command", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const first = await mgr.admit({ kind: "test", command: "bun run vitest run", revision: "rev-7" });
        if (!first.accepted)
            throw new Error("unreachable");
        const other = await mgr.admit({ kind: "test", command: "bun run vitest run", revision: "rev-8" });
        expect(other.accepted).toBe(false);
        if (other.accepted)
            throw new Error("unreachable");
        expect(other.reason).toBe("test-slot-busy");
        expect(other.running?.id).toBe(first.job.id);
    });
    it("RF-3252: a different command with the same revision is not the same command", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        await mgr.admit({ kind: "test", command: "bun run vitest run tests/unit", revision: "rev-7" });
        const other = await mgr.admit({ kind: "test", command: "bun run vitest run tests/integration", revision: "rev-7" });
        expect(other.accepted).toBe(false);
    });
    it("RF-3252: idempotency does not apply without a command identity", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        const first = await mgr.admit({ kind: "test" });
        if (!first.accepted)
            throw new Error("unreachable");
        const again = await mgr.admit({ kind: "test" });
        expect(again.accepted).toBe(false);
    });
});
describe("RF-3253: eviction always hits the oldest NON-TEST job", () => {
    it("RF-3253: a test older than every task is never the eviction victim", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const test = await mgr.admit({ kind: "test", command: "vitest run", revision: "r1", process: { pid: 5001, pgid: 5001 } });
        rec.alive.add(5001);
        t += 10;
        const oldestTask = await mgr.admit({ kind: "task", process: { pid: 5002, pgid: 5002 } });
        rec.alive.add(5002);
        t += 10;
        const newerTask = await mgr.admit({ kind: "task", process: { pid: 5003, pgid: 5003 } });
        rec.alive.add(5003);
        t += 10;
        const admitted = await mgr.admit({ kind: "task" });
        if (!admitted.accepted)
            throw new Error("unreachable");
        expect(admitted.evicted.map((j) => j.id)).toEqual([oldestTask.accepted ? oldestTask.job.id : ""]);
        expect(mgr.get(test.accepted ? test.job.id : "")?.status).toBe("running");
        expect(mgr.get(newerTask.accepted ? newerTask.job.id : "")?.status).toBe("running");
        expect(rec.calls.some((c) => c.pid === -5001)).toBe(false);
    });
    it("RF-3253: several tasks are evicted in age order while the test survives", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const test = await mgr.admit({ kind: "test", command: "vitest run", revision: "r1" });
        const tasks = [];
        for (let i = 0; i < 2; i += 1) {
            t += 10;
            const r = await mgr.admit({ kind: "task" });
            if (r.accepted)
                tasks.push(r.job.id);
        }
        t += 10;
        const second = await mgr.admit({ kind: "task" });
        if (!second.accepted)
            throw new Error("unreachable");
        expect(second.evicted.map((j) => j.id)).toEqual([tasks[0]]);
        t += 10;
        const third = await mgr.admit({ kind: "task" });
        if (!third.accepted)
            throw new Error("unreachable");
        expect(third.evicted.map((j) => j.id)).toEqual([tasks[1]]);
        expect(mgr.get(test.accepted ? test.job.id : "")?.status).toBe("running");
        expect(runningIds(mgr)).toHaveLength(3);
    });
    it("RF-3253: a new test evicts the oldest non-test when the queue is full", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const first = await mgr.admit({ kind: "task", process: { pid: 6001, pgid: 6001 } });
        rec.alive.add(6001);
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        const admitted = await mgr.admit({ kind: "test", command: "vitest run", revision: "r1" });
        expect(admitted.accepted).toBe(true);
        if (!admitted.accepted)
            throw new Error("unreachable");
        expect(admitted.evicted.map((j) => j.id)).toEqual([first.accepted ? first.job.id : ""]);
        expect(mgr.running().filter((j) => j.kind === "test")).toHaveLength(1);
        expect(mgr.running()).toHaveLength(3);
    });
});
describe("RF-3254: eviction kills the group, keeps partial output, discards the dump", () => {
    it("RF-3254: eviction terminates the victim with SIGTERM then SIGKILL on its process group", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const victim = await mgr.admit({ kind: "task", process: { pid: 7001, pgid: 7001 } });
        rec.alive.add(7001);
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        if (!victim.accepted)
            throw new Error("unreachable");
        expect(rec.calls).toEqual([
            { pid: -7001, sig: "SIGTERM" },
            { pid: -7001, sig: "SIGKILL" },
        ]);
        expect(mgr.get(victim.job.id)?.reason).toBe("evicted");
    });
    it("RF-3254: the partial out.log survives and the dump is discarded", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const victim = await mgr.admit({ kind: "task", process: { pid: 7101, pgid: 7101 } });
        if (!victim.accepted)
            throw new Error("unreachable");
        rec.alive.add(7101);
        await mgr.appendOutput(victim.job.id, "partial line before eviction\n");
        fs.writeFileSync(path.join(ledgerDir(victim.job.id), "state.json"), JSON.stringify({ jobs: { [victim.job.id]: { secret: 1 } } }));
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        const out = fs.readFileSync(path.join(ledgerDir(victim.job.id), "out.log"), "utf8");
        expect(out).toContain("partial line before eviction");
        expect(fs.existsSync(path.join(ledgerDir(victim.job.id), "state.json"))).toBe(false);
        expect(mgr.get(victim.job.id)?.mergeState).toBe("discarded");
    });
    it("RF-3254: a victim that dies on SIGTERM is not SIGKILLed", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, {
            now: () => t,
            sleep: async () => {
                rec.alive.delete(7201);
            },
        });
        const victim = await mgr.admit({ kind: "task", process: { pid: 7201, pgid: 7201 } });
        rec.alive.add(7201);
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        t += 10;
        await mgr.admit({ kind: "task" });
        if (!victim.accepted)
            throw new Error("unreachable");
        expect(rec.calls).toEqual([{ pid: -7201, sig: "SIGTERM" }]);
    });
});
describe("RF-3255: the job budget is a TTL in milliseconds", () => {
    it("RF-3255: timeout beyond 30 minutes is clamped to the ceiling", async () => {
        const rec = recorder();
        const mgr = manager(rec, { now: () => 1_000_000 });
        const res = await mgr.admit({ kind: "task", timeoutMs: 3_600_000 });
        if (!res.accepted)
            throw new Error("unreachable");
        expect(res.job.timeoutMs).toBe(DEFAULT_MAX_JOB_TIMEOUT_MS);
        expect(Date.parse(res.job.deadlineAt) - Date.parse(res.job.createdAt)).toBe(DEFAULT_MAX_JOB_TIMEOUT_MS);
    });
    it("RF-3255: a non-positive budget falls back to the default", async () => {
        const rec = recorder();
        const mgr = manager(rec, { now: () => 1_000_000 });
        const zero = await mgr.admit({ kind: "task", timeoutMs: 0 });
        const negative = await mgr.admit({ kind: "task", timeoutMs: -5 });
        expect(zero.accepted && zero.job.timeoutMs).toBe(DEFAULT_MAX_JOB_TIMEOUT_MS);
        expect(negative.accepted && negative.job.timeoutMs).toBe(DEFAULT_MAX_JOB_TIMEOUT_MS);
    });
    it("RF-3255: the deadline boundary is exact — alive one millisecond before, killed at it", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const job = await mgr.admit({ kind: "task", timeoutMs: 100, process: { pid: 8001, pgid: 8001 } });
        rec.alive.add(8001);
        if (!job.accepted)
            throw new Error("unreachable");
        t += 99;
        expect(await mgr.sweepExpired()).toEqual([]);
        expect(mgr.get(job.job.id)?.status).toBe("running");
        t += 1;
        const killed = await mgr.sweepExpired();
        expect(killed.map((j) => j.id)).toEqual([job.job.id]);
        expect(mgr.get(job.job.id)?.status).toBe("killed");
        expect(mgr.get(job.job.id)?.reason).toBe("ttl");
        expect(rec.calls).toEqual([
            { pid: -8001, sig: "SIGTERM" },
            { pid: -8001, sig: "SIGKILL" },
        ]);
    });
    it("RF-3255: an expired test no longer blocks the test slot", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const stale = await mgr.admit({ kind: "test", command: "vitest old", revision: "r1", timeoutMs: 50 });
        t += 51;
        const fresh = await mgr.admit({ kind: "test", command: "vitest new", revision: "r1", timeoutMs: 50 });
        expect(fresh.accepted).toBe(true);
        if (!fresh.accepted)
            throw new Error("unreachable");
        expect(stale.accepted && mgr.get(stale.job.id)?.status).toBe("killed");
        expect(fresh.deduped).toBe(false);
    });
    it("RF-3255: sweeping is idempotent and only reports jobs it actually killed", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        const job = await mgr.admit({ kind: "task", timeoutMs: 10, process: { pid: 8002, pgid: 8002 } });
        rec.alive.add(8002);
        if (!job.accepted)
            throw new Error("unreachable");
        t += 11;
        expect((await mgr.sweepExpired()).length).toBe(1);
        expect(await mgr.sweepExpired()).toEqual([]);
        expect(rec.calls.filter((c) => c.sig === "SIGKILL")).toHaveLength(1);
    });
});
describe("RF-3259: kill targets owned processes only (policy half)", () => {
    it("RF-3259: a recorded start time that no longer matches suppresses the signal", async () => {
        const rec = recorder();
        const mgr = manager(rec, { now: () => 1_000_000 });
        rec.alive.add(9001);
        rec.startTimes.set(9001, "555");
        const job = await mgr.admit({ kind: "task", process: { pid: 9001, pgid: 9001, startTime: "111" } });
        if (!job.accepted)
            throw new Error("unreachable");
        await mgr.kill(job.job.id, "shutdown");
        expect(rec.calls).toEqual([]);
        expect(mgr.get(job.job.id)?.status).toBe("killed");
    });
    it("RF-3259: a recorded pgid that no longer matches suppresses the signal", async () => {
        const rec = recorder();
        const mgr = manager(rec, { now: () => 1_000_000 });
        rec.alive.add(9002);
        rec.startTimes.set(9002, "777");
        const job = await mgr.admit({ kind: "task", process: { pid: 9002, pgid: 9002, startTime: "777" } });
        if (!job.accepted)
            throw new Error("unreachable");
        // The recorded group is verified against the live group before any signal.
        const live = { ...job.job, pgid: 999999 };
        await mgr.attachProcess(job.job.id, { pid: 9002, pgid: 999999, startTime: "777" });
        await mgr.kill(job.job.id, "shutdown");
        expect(live.pgid).toBe(999999);
        expect(rec.calls).toEqual([]);
        expect(mgr.get(job.job.id)?.status).toBe("killed");
    });
    it("RF-3259: a pid the OS already reaped is terminalized without a signal", async () => {
        const rec = recorder();
        const mgr = manager(rec, { now: () => 1_000_000 });
        const job = await mgr.admit({ kind: "task", process: { pid: 9003, pgid: 9003 } });
        if (!job.accepted)
            throw new Error("unreachable");
        expect(rec.alive.has(9003)).toBe(false);
        await mgr.kill(job.job.id, "shutdown");
        expect(rec.calls).toEqual([]);
        expect(mgr.get(job.job.id)?.status).toBe("killed");
        expect(mgr.get(job.job.id)?.reason).toBe("shutdown");
    });
});
describe("RNF-3250: admission stays bounded under churn", () => {
    it("RNF-3250: twenty admissions keep at most three running jobs and a clean ledger", async () => {
        let t = 1_000_000;
        const rec = recorder();
        const mgr = manager(rec, { now: () => t });
        for (let i = 0; i < 20; i += 1) {
            t += 1;
            await mgr.admit({ kind: "task", process: { pid: 10_000 + i, pgid: 10_000 + i } });
            rec.alive.add(10_000 + i);
            expect(mgr.running().length).toBeLessThanOrEqual(DEFAULT_MAX_JOBS);
        }
        const dirs = fs.readdirSync(path.join(root, ".agent", "jobs"));
        expect(dirs).toHaveLength(20);
        for (const id of dirs) {
            expect(() => JSON.parse(fs.readFileSync(path.join(ledgerDir(id), "meta.json"), "utf8"))).not.toThrow();
            expect(fs.readdirSync(ledgerDir(id)).filter((f) => f.includes(".tmp"))).toEqual([]);
        }
        expect(mgr.running()).toHaveLength(3);
    });
    it("RNF-3250: a refusal never throws and never mutates the queue", async () => {
        const rec = recorder();
        const mgr = manager(rec);
        await mgr.admit({ kind: "test", command: "vitest run", revision: "r1" });
        const before = JSON.stringify(mgr.list());
        const results = await Promise.all([
            mgr.admit({ kind: "test", command: "vitest other", revision: "r1" }),
            mgr.admit({ kind: "test", command: "vitest third", revision: "r1" }),
        ]);
        expect(results.every((r) => !r.accepted)).toBe(true);
        expect(JSON.stringify(mgr.list())).toBe(before);
    });
});
