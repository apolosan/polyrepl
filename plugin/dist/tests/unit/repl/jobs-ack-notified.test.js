// tests/unit/repl/jobs-ack-notified.test.ts
// RF-3270..RF-3274, RNF-3270 — ledger ack/notified + jobs.ack/output/wait semantics.
//
// The ledger record gains two boolean flags: `acked` (agent has consumed the
// outcome) and `notified` (a push has been attempted). The helper surface
// `jobs.ack(id)`, `jobs.output(id)`, `jobs.wait(id)` are idempotent and
// at-least-once: a second ack is a no-op, wait resolves to the same record.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { JobManager, mergeJobNamespace } from "../../../src/repl/jobs.js";
let root = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-ack-"));
});
afterEach(() => {
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function silentSignals() {
    return { signal() { }, isAlive: () => false, startTime: () => null, groupOf: () => null };
}
function mgr(extra = {}) {
    return new JobManager({ root, signals: silentSignals(), sleep: async () => { }, ...extra });
}
function dir(id) { return path.join(root, ".agent", "jobs", id); }
function meta(id) { return JSON.parse(fs.readFileSync(path.join(dir(id), "meta.json"), "utf8")); }
describe("RF-3270: ack and notified flags exist and default to false", () => {
    it("RF-3270: a running record has acked=false, notified=false", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        expect(meta(res.job.id).acked).toBe(false);
        expect(meta(res.job.id).notified).toBe(false);
    });
    it("RF-3270: a completed record has acked=false, notified=false", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        expect(meta(res.job.id).acked).toBe(false);
        expect(meta(res.job.id).notified).toBe(false);
    });
});
describe("RF-3271: jobs.ack(id) marks acked=true idempotently", () => {
    it("RF-3271: first ack marks the record acked and returns the record", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        const acked = await m.ack(res.job.id);
        expect(acked.acked).toBe(true);
        expect(meta(res.job.id).acked).toBe(true);
    });
    it("RF-3271: second ack is a no-op and returns the same record", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        const first = await m.ack(res.job.id);
        const second = await m.ack(res.job.id);
        expect(second).toEqual(first);
        expect(meta(res.job.id).seq).toBe(first.seq);
    });
    it("RF-3271: ack on unknown id returns null and does not throw", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const result = await m.ack("J999");
        expect(result).toBeNull();
    });
    it("RF-3271: ack on a running job is refused (only terminal jobs can be acked)", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const result = await m.ack(res.job.id);
        expect(result).toBeNull();
        expect(meta(res.job.id).acked).toBe(false);
    });
});
describe("RF-3272: jobs.output(id) returns the full record with out.log content", () => {
    it("RF-3272: output returns the record plus the accumulated out.log", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.appendOutput(res.job.id, "line 1\nline 2\n");
        await m.complete(res.job.id, { exitCode: 0, output: "final\n" });
        const out = await m.output(res.job.id);
        expect(out).not.toBeNull();
        if (!out)
            throw new Error("unreachable");
        expect(out.output).toContain("line 1");
        expect(out.output).toContain("line 2");
        expect(out.output).toContain("final");
        expect(out.record.id).toBe(res.job.id);
    });
    it("RF-3272: output on unknown id returns null", async () => {
        const m = mgr({ now: () => 1_000_000 });
        expect(await m.output("J999")).toBeNull();
    });
    it("RF-3272: output on a running job returns the record with current out.log", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.appendOutput(res.job.id, "running output\n");
        const out = await m.output(res.job.id);
        expect(out).not.toBeNull();
        if (!out)
            throw new Error("unreachable");
        expect(out.output).toContain("running output");
    });
});
describe("RF-3273: jobs.wait(id) resolves when the job reaches a terminal state", () => {
    it("RF-3273: wait on a running job resolves when it completes", async () => {
        const m = mgr({ now: () => 1_000_000, sleep: async (ms) => { if (ms > 100)
                return; await new Promise(r => setTimeout(r, ms)); } });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const waitPromise = m.wait(res.job.id);
        await new Promise(r => setTimeout(r, 5));
        await m.complete(res.job.id, { exitCode: 0 });
        const record = await waitPromise;
        expect(record.status).toBe("done");
    });
    it("RF-3273: wait on an already terminal job resolves immediately", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        const record = await m.wait(res.job.id);
        expect(record.status).toBe("done");
    });
    it("RF-3273: wait on unknown id rejects", async () => {
        const m = mgr({ now: () => 1_000_000 });
        await expect(m.wait("J999")).rejects.toThrow(/unknown/);
    });
    it("RF-3273: multiple concurrent waits on the same job all resolve", async () => {
        const m = mgr({ now: () => 1_000_000, sleep: async (ms) => { if (ms > 100)
                return; await new Promise(r => setTimeout(r, ms)); } });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const waits = Promise.all([m.wait(res.job.id), m.wait(res.job.id), m.wait(res.job.id)]);
        await m.complete(res.job.id, { exitCode: 0 });
        const [r1, r2, r3] = await waits;
        expect([r1, r2, r3].every(r => r.status === "done")).toBe(true);
    });
});
describe("RF-3274: the acked flag is part of the merge gate", () => {
    it("RF-3274: an acked job never merges its dump", () => {
        const parent = { jobs: { J1: { a: 1 } } };
        const child = { jobs: { J1: { b: 2 } } };
        const out = mergeJobNamespace(parent, "J1", child, { status: "done", acked: true });
        expect(out.merged).toBe(false);
        expect(out.reason).toBe("not-running");
    });
    it("RF-3274: a non-acked terminal job merges", () => {
        const parent = { jobs: { J1: { a: 1 } } };
        const child = { jobs: { J1: { b: 2 } } };
        const out = mergeJobNamespace(parent, "J1", child, { status: "done", acked: false });
        expect(out.merged).toBe(true);
        const merged = out.state.jobs.J1;
        expect(merged.b).toBe(2);
    });
});
describe("RNF-3270: ack/output/wait are non-blocking and bounded", () => {
    it("RNF-3270: ack/output/wait never block on I/O", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        const start = Date.now();
        await Promise.all([m.ack(res.job.id), m.output(res.job.id), m.wait(res.job.id)]);
        expect(Date.now() - start).toBeLessThan(50);
    });
});
