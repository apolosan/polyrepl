// tests/integration/jobs-orphan-kill.test.ts
// RF-3259, RF-3260, RNF-3251 — process-group ownership and orphan-free teardown.
//
// These cases use REAL detached process groups (sh -c with background children):
// the policy half of ownership lives in the unit battery; this file proves the
// kernel actually receives the signals and that no child outlives its job.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../helpers/tmpdir.js";
import { JobManager } from "../../src/repl/jobs.js";
let root = "";
const spawned = [];
beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-orphan-"));
});
afterEach(() => {
    for (const child of spawned.splice(0)) {
        if (child.pid === undefined)
            continue;
        try {
            process.kill(-child.pid, "SIGKILL");
        }
        catch {
            /* already gone */
        }
        try {
            child.kill("SIGKILL");
        }
        catch {
            /* already gone */
        }
    }
});
afterAll(() => {
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
/** A detached shell that leaves one background child and waits for it. */
function spawnGroup(script = "sleep 30 & sleep 30") {
    const child = spawn("sh", ["-c", script], { detached: true, stdio: "ignore" });
    spawned.push(child);
    return {
        child,
        pids: async () => {
            const pids = [child.pid];
            // The background child is one level down; read it from /proc children.
            try {
                const kids = fs
                    .readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, "utf8")
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean)
                    .map(Number);
                pids.push(...kids);
            }
            catch {
                /* shell already gone: only the leader is known */
            }
            return pids;
        },
    };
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
async function waitGone(pids, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        if (pids.every((pid) => !alive(pid)))
            return true;
        if (Date.now() > deadline)
            return false;
        await new Promise((r) => setTimeout(r, 20));
    }
}
function manager(extra = {}) {
    return new JobManager({ root, killGraceMs: 100, ...extra });
}
function dir(id) {
    return path.join(root, ".agent", "jobs", id);
}
function readMeta(id) {
    return JSON.parse(fs.readFileSync(path.join(dir(id), "meta.json"), "utf8"));
}
describe("RF-3260: no orphan survives a job", () => {
    it("RF-3260: kill terminates the leader AND its background child", async () => {
        const m = manager();
        const group = spawnGroup("sleep 30 & sleep 30");
        await new Promise((r) => setTimeout(r, 100));
        const pids = await group.pids();
        expect(pids.length).toBeGreaterThanOrEqual(1);
        const res = await m.admit({ kind: "task", process: { pid: group.child.pid, pgid: group.child.pid } });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.kill(res.job.id, "evicted");
        expect(await waitGone(pids)).toBe(true);
        expect(readMeta(res.job.id).status).toBe("evicted");
    });
    it("RF-3260: a process that ignores SIGTERM is escalated to SIGKILL", async () => {
        const m = manager({ killGraceMs: 120 });
        const group = spawnGroup('trap "" TERM; sleep 30');
        await new Promise((r) => setTimeout(r, 100));
        const pid = group.child.pid;
        const res = await m.admit({ kind: "task", process: { pid, pgid: pid } });
        if (!res.accepted)
            throw new Error("unreachable");
        const started = Date.now();
        await m.kill(res.job.id, "shutdown");
        expect(Date.now() - started).toBeGreaterThanOrEqual(100);
        expect(await waitGone([pid])).toBe(true);
        expect(readMeta(res.job.id).status).toBe("killed");
        expect(readMeta(res.job.id).reason).toBe("shutdown");
    });
    it("RF-3260: dispose tears down every running group and terminalizes every record", async () => {
        const m = manager({ killGraceMs: 50 });
        const groups = [spawnGroup("sleep 30"), spawnGroup("sleep 30"), spawnGroup("sleep 30")];
        await new Promise((r) => setTimeout(r, 100));
        const ids = [];
        for (const g of groups) {
            const res = await m.admit({ kind: "task", process: { pid: g.child.pid, pgid: g.child.pid } });
            if (res.accepted)
                ids.push(res.job.id);
        }
        expect(ids).toHaveLength(3);
        const started = Date.now();
        await m.dispose();
        expect(Date.now() - started).toBeLessThan(2000);
        expect(m.running()).toEqual([]);
        for (const id of ids) {
            expect(readMeta(id).status).toBe("killed");
            expect(readMeta(id).reason).toBe("shutdown");
        }
        expect(await waitGone(groups.map((g) => g.child.pid))).toBe(true);
    });
    it("RF-3260: the exit sweep sends SIGKILL synchronously and writes terminal meta", async () => {
        const m = manager();
        const group = spawnGroup("sleep 30");
        await new Promise((r) => setTimeout(r, 100));
        const pid = group.child.pid;
        const res = await m.admit({ kind: "task", process: { pid, pgid: pid } });
        if (!res.accepted)
            throw new Error("unreachable");
        m.sweepOnExitSync();
        expect(await waitGone([pid], 2000)).toBe(true);
        const record = readMeta(res.job.id);
        expect(record.status).toBe("killed");
        expect(record.reason).toBe("shutdown");
    });
});
describe("RF-3259: ownership is verified against the live process", () => {
    it("RF-3259: a bystander whose recorded start time is stale is never signalled", async () => {
        const m = manager();
        const bystander = spawn("sleep", ["5"], { detached: true, stdio: "ignore" });
        spawned.push(bystander);
        await new Promise((r) => setTimeout(r, 80));
        const pid = bystander.pid;
        const res = await m.admit({ kind: "task", process: { pid, pgid: pid, startTime: "1" } });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.kill(res.job.id, "evicted");
        await new Promise((r) => setTimeout(r, 200));
        expect(alive(pid)).toBe(true);
        expect(readMeta(res.job.id).status).toBe("evicted");
    });
    it("RF-3259: a recorded group that is not the live group is never signalled", async () => {
        const m = manager();
        const bystander = spawn("sleep", ["5"], { detached: true, stdio: "ignore" });
        spawned.push(bystander);
        await new Promise((r) => setTimeout(r, 80));
        const pid = bystander.pid;
        const res = await m.admit({ kind: "task", process: { pid, pgid: 1 } });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.kill(res.job.id, "evicted");
        await new Promise((r) => setTimeout(r, 200));
        expect(alive(pid)).toBe(true);
        expect(readMeta(res.job.id).status).toBe("evicted");
    });
    it("RF-3259: the true owner is killed even when the record carries no start time", async () => {
        const m = manager({ killGraceMs: 50 });
        const group = spawnGroup("sleep 30");
        await new Promise((r) => setTimeout(r, 100));
        const pid = group.child.pid;
        const res = await m.admit({ kind: "task", process: { pid, pgid: pid } });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.kill(res.job.id, "evicted");
        expect(await waitGone([pid])).toBe(true);
    });
});
describe("RNF-3251: teardown is bounded by the grace window", () => {
    it("RNF-3251: killing three groups costs one grace window, not three", async () => {
        const m = manager({ killGraceMs: 200 });
        const groups = [spawnGroup("sleep 30"), spawnGroup("sleep 30"), spawnGroup("sleep 30")];
        await new Promise((r) => setTimeout(r, 120));
        for (const g of groups) {
            await m.admit({ kind: "task", process: { pid: g.child.pid, pgid: g.child.pid } });
        }
        const started = Date.now();
        await m.dispose();
        const elapsed = Date.now() - started;
        expect(elapsed).toBeLessThan(1200);
        expect(await waitGone(groups.map((g) => g.child.pid))).toBe(true);
    });
});
