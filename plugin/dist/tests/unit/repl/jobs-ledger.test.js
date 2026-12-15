// tests/unit/repl/jobs-ledger.test.ts
// RF-3256..RF-3258, RF-3262, RNF-3250 (no residue) — durable job ledger.
//
// The ledger under `.agent/jobs/<id>/` is the single source of truth for a job.
// Every transition rewrites `meta.json` through a temp file + rename, so a reader
// never observes a half-written record; terminal states are immutable, and the
// record for a job that nobody owns any more is reconciled on load.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../../helpers/tmpdir.js";
import { JobManager, mergeJobNamespace } from "../../../src/repl/jobs.js";
let root = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-ledger-"));
});
afterEach(() => {
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function silentSignals() {
    return {
        signal() { },
        isAlive: () => false,
        startTime: () => null,
    };
}
function mgr(extra = {}) {
    return new JobManager({ root, signals: silentSignals(), sleep: async () => { }, ...extra });
}
function dir(id) {
    return path.join(root, ".agent", "jobs", id);
}
function meta(id) {
    return JSON.parse(fs.readFileSync(path.join(dir(id), "meta.json"), "utf8"));
}
const REQUIRED = [
    "id",
    "kind",
    "status",
    "seq",
    "createdAt",
    "deadlineAt",
    "timeoutMs",
    "finishedAt",
    "exitCode",
    "reason",
    "pid",
    "pgid",
    "pidStartTime",
    "mergeState",
    "outputBytes",
];
describe("RF-3256: every transition is atomic and never rewrites the record in place", () => {
    it("RF-3256: the first meta.json carries the complete running record", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task", timeoutMs: 5000, process: { pid: 42, pgid: 42 } });
        if (!res.accepted)
            throw new Error("unreachable");
        const record = meta(res.job.id);
        for (const field of REQUIRED)
            expect(record).toHaveProperty(field);
        expect(record.status).toBe("running");
        expect(record.seq).toBe(1);
        expect(record.pid).toBe(42);
        expect(record.pgid).toBe(42);
        expect(record.timeoutMs).toBe(5000);
        expect(record.createdAt).toBe(new Date(1_000_000).toISOString());
        expect(fs.readdirSync(dir(res.job.id)).filter((f) => f.includes(".tmp"))).toEqual([]);
    });
    it("RF-3256: seq advances by exactly one per transition", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        expect(meta(res.job.id).seq).toBe(1);
        await m.appendOutput(res.job.id, "a\n");
        expect(meta(res.job.id).seq).toBe(2);
        await m.complete(res.job.id, { exitCode: 0, output: "b\n" });
        expect(meta(res.job.id).seq).toBe(3);
        await m.complete(res.job.id, { exitCode: 0 });
        expect(meta(res.job.id).seq).toBe(3);
    });
    it("RF-3256: a reader interleaved with 120 transitions always sees valid JSON", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const reads = [];
        for (let i = 0; i < 120; i += 1) {
            await m.appendOutput(res.job.id, `line ${i}\n`);
            const text = fs.readFileSync(path.join(dir(res.job.id), "meta.json"), "utf8");
            reads.push(JSON.parse(text).seq);
        }
        expect(reads).toHaveLength(120);
        expect(reads).toEqual([...reads].sort((a, b) => a - b));
        expect(fs.readdirSync(dir(res.job.id)).filter((f) => f.includes(".tmp"))).toEqual([]);
    });
    it("RF-3256: out.log accumulates output and outputBytes counts what was appended", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.appendOutput(res.job.id, "alpha\n");
        await m.appendOutput(res.job.id, "beta\n");
        await m.complete(res.job.id, { exitCode: 0, output: "gamma\n" });
        expect(fs.readFileSync(path.join(dir(res.job.id), "out.log"), "utf8")).toBe("alpha\nbeta\ngamma\n");
        expect(meta(res.job.id).outputBytes).toBe("alpha\nbeta\ngamma\n".length);
    });
});
describe("RF-3257: terminal states are immutable", () => {
    it("RF-3257: complete after kill is refused and does not resurrect the job", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.kill(res.job.id, "shutdown");
        const late = await m.complete(res.job.id, { exitCode: 0, output: "late\n" });
        expect(late.applied).toBe(false);
        expect(meta(res.job.id).status).toBe("killed");
        expect(meta(res.job.id).reason).toBe("shutdown");
        const outPath = path.join(dir(res.job.id), "out.log");
        expect(fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "").not.toContain("late");
    });
    it("RF-3257: kill after done is refused and keeps the completed record", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.complete(res.job.id, { exitCode: 0 });
        const late = await m.kill(res.job.id, "evicted");
        expect(late.applied).toBe(false);
        expect(meta(res.job.id).status).toBe("done");
        expect(meta(res.job.id).exitCode).toBe(0);
    });
    it("RF-3257: output after death is refused", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.fail(res.job.id, { message: "boom", exitCode: 2 });
        const late = await m.appendOutput(res.job.id, "after death\n");
        expect(late.applied).toBe(false);
        expect(meta(res.job.id).status).toBe("failed");
    });
    it("RF-3257: a failing exit code produces failed, a zero exit produces done", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const ok = await m.admit({ kind: "task" });
        const bad = await m.admit({ kind: "task" });
        if (!ok.accepted || !bad.accepted)
            throw new Error("unreachable");
        await m.complete(ok.job.id, { exitCode: 0 });
        await m.complete(bad.job.id, { exitCode: 3 });
        expect(meta(ok.job.id).status).toBe("done");
        expect(meta(ok.job.id).reason).toBe("completed");
        expect(meta(bad.job.id).status).toBe("failed");
        expect(meta(bad.job.id).reason).toBe("exit");
        expect(meta(bad.job.id).exitCode).toBe(3);
        expect(meta(ok.job.id).finishedAt).not.toBeNull();
    });
    it("RF-3257: kill is idempotent — the second call applies nothing", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        expect((await m.kill(res.job.id, "shutdown")).applied).toBe(true);
        expect((await m.kill(res.job.id, "evicted")).applied).toBe(false);
        expect(meta(res.job.id).reason).toBe("shutdown");
        expect(meta(res.job.id).seq).toBe(2);
    });
    it("RF-3257: unknown ids are reported, never invented", async () => {
        const m = mgr({ now: () => 1_000_000 });
        expect(m.get("J999")).toBeNull();
        expect((await m.complete("J999", { exitCode: 0 })).applied).toBe(false);
        expect((await m.kill("J999", "shutdown")).applied).toBe(false);
        expect(fs.existsSync(dir("J999"))).toBe(false);
    });
});
describe("RF-3258: the ledger survives restarts and hostile files", () => {
    it("RF-3258: ids continue from the on-disk ledger", async () => {
        const first = mgr({ now: () => 1_000_000 });
        const a = await first.admit({ kind: "task" });
        const b = await first.admit({ kind: "task" });
        if (!a.accepted || !b.accepted)
            throw new Error("unreachable");
        expect([a.job.id, b.job.id]).toEqual(["J1", "J2"]);
        const restarted = mgr({ now: () => 2_000_000 });
        const c = await restarted.admit({ kind: "task" });
        if (!c.accepted)
            throw new Error("unreachable");
        expect(c.job.id).toBe("J3");
    });
    it("RF-3258: a running record with no live process is reconciled to killed/orphan", async () => {
        fs.mkdirSync(dir("J1"), { recursive: true });
        fs.writeFileSync(path.join(dir("J1"), "meta.json"), JSON.stringify({
            id: "J1", kind: "task", status: "running", seq: 1,
            createdAt: "2026-01-01T00:00:00.000Z", deadlineAt: "2026-01-01T00:30:00.000Z",
            timeoutMs: 1000, finishedAt: null, exitCode: null, reason: null,
            pid: 424242, pgid: 424242, pidStartTime: null, mergeState: "pending", outputBytes: 0,
        }));
        const m = mgr({ now: () => 1_000_000 });
        const record = m.get("J1");
        expect(record?.status).toBe("killed");
        expect(record?.reason).toBe("orphan");
        expect(record?.mergeState).toBe("discarded");
        expect(meta("J1").status).toBe("killed");
    });
    it("RF-3258: a terminal record is left untouched on load", async () => {
        const first = mgr({ now: () => 1_000_000 });
        const res = await first.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await first.complete(res.job.id, { exitCode: 0 });
        const before = JSON.stringify(meta(res.job.id));
        const restarted = mgr({ now: () => 2_000_000 });
        expect(JSON.stringify(meta(res.job.id))).toBe(before);
        expect(restarted.get(res.job.id)?.status).toBe("done");
    });
    it("RF-3258: a corrupt meta.json is skipped with a warning and does not break the queue", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const ok = await m.admit({ kind: "task" });
        if (!ok.accepted)
            throw new Error("unreachable");
        fs.mkdirSync(dir("J7"), { recursive: true });
        fs.writeFileSync(path.join(dir("J7"), "meta.json"), "{not json");
        const restarted = mgr({ now: () => 2_000_000 });
        expect(restarted.get(ok.job.id)?.status).toBe("running");
        expect(restarted.get("J7")).toBeNull();
        expect(restarted.list().map((j) => j.id)).toEqual([ok.job.id]);
        expect(restarted.running()).toHaveLength(1);
    });
    it("RF-3258: meta files outside the ledger directory are not consulted", async () => {
        fs.mkdirSync(path.join(root, ".agent", "jobs"), { recursive: true });
        fs.writeFileSync(path.join(root, ".agent", "jobs", "meta.json"), "{}\n");
        const m = mgr({ now: () => 1_000_000 });
        expect(m.list()).toEqual([]);
        const res = await m.admit({ kind: "task" });
        expect(res.accepted && res.job.id).toBe("J1");
    });
});
describe("RF-3262: AGENT_STATE merge is confined to jobs[id]", () => {
    const live = { status: "running" };
    it("RF-3262: only jobs[id] keys merge, last-writer-wins per key", () => {
        const parent = { jobs: { J1: { a: 1, b: 2 }, J2: { keep: true } }, other: "parent" };
        const child = {
            jobs: { J1: { b: 9, c: 3 }, J2: { hijack: true } },
            secret: "child",
            other: "child",
        };
        const out = mergeJobNamespace(parent, "J1", child, live);
        expect(out.merged).toBe(true);
        expect(out.state.jobs).toEqual({ J1: { a: 1, b: 9, c: 3 }, J2: { keep: true } });
        expect(out.state.other).toBe("parent");
        expect(out.state).not.toHaveProperty("secret");
    });
    it("RF-3262: nested values are replaced wholesale, not deep-merged", () => {
        const parent = { jobs: { J1: { nested: { a: 1, b: 2 } } } };
        const child = { jobs: { J1: { nested: { b: 5 } } } };
        const out = mergeJobNamespace(parent, "J1", child, live);
        expect(out.state.jobs.J1.nested).toEqual({ b: 5 });
    });
    it("RF-3262: the state of a dead job is never merged", () => {
        for (const status of ["killed", "evicted", "failed", "done"]) {
            const parent = { jobs: { J1: { a: 1 } } };
            const out = mergeJobNamespace(parent, "J1", { jobs: { J1: { b: 2 } } }, { status });
            expect(out.merged).toBe(false);
            expect(out.reason).toBe("not-running");
            expect(out.state.jobs).toEqual({ J1: { a: 1 } });
        }
    });
    it("RF-3262: a child without the job namespace merges nothing", () => {
        const parent = { jobs: { J1: { a: 1 } } };
        const out = mergeJobNamespace(parent, "J1", { jobs: { J2: { x: 1 } } }, live);
        expect(out.merged).toBe(false);
        expect(out.reason).toBe("no-namespace");
        expect(out.state.jobs).toEqual({ J1: { a: 1 } });
    });
    it("RF-3262: a non-object jobs map is replaced, not thrown on", () => {
        for (const jobs of ["nope", 7, null, [1, 2]]) {
            const out = mergeJobNamespace({ jobs }, "J1", { jobs: { J1: { k: 1 } } }, live);
            expect(out.merged).toBe(true);
            expect(out.state.jobs).toEqual({ J1: { k: 1 } });
        }
    });
    it("RF-3262: prototype pollution keys are dropped", () => {
        const child = JSON.parse('{"jobs":{"J1":{"__proto__":{"polluted":true},"constructor":1,"ok":2}}}');
        const out = mergeJobNamespace({}, "J1", child, live);
        const merged = out.state.jobs.J1;
        expect(merged.ok).toBe(2);
        expect(merged).not.toHaveProperty("__proto__");
        expect({}.polluted).toBeUndefined();
        expect(out.merged).toBe(true);
    });
    it("RF-3262: merging never mutates its inputs", () => {
        const parent = JSON.parse('{"jobs":{"J1":{"a":1}}}');
        const child = JSON.parse('{"jobs":{"J1":{"a":2}}}');
        const parentBefore = JSON.stringify(parent);
        const childBefore = JSON.stringify(child);
        mergeJobNamespace(parent, "J1", child, live);
        expect(JSON.stringify(parent)).toBe(parentBefore);
        expect(JSON.stringify(child)).toBe(childBefore);
    });
    it("RF-3262: a terminalized job's dump is discarded from disk", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        fs.writeFileSync(path.join(dir(res.job.id), "state.json"), '{"jobs":{}}');
        await m.kill(res.job.id, "shutdown");
        expect(fs.existsSync(path.join(dir(res.job.id), "state.json"))).toBe(false);
        expect(m.get(res.job.id)?.mergeState).toBe("discarded");
    });
    it("RF-3262: the merge outcome is recorded as merged", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        await m.markMerged(res.job.id);
        expect(m.get(res.job.id)?.mergeState).toBe("merged");
    });
});
describe("RNF-3250: ledger writes leave no debris", () => {
    it("RNF-3250: dispose is idempotent and leaves no temp file behind", async () => {
        const m = mgr({ now: () => 1_000_000 });
        const a = await m.admit({ kind: "task" });
        const b = await m.admit({ kind: "task" });
        await m.dispose();
        await m.dispose();
        if (!a.accepted || !b.accepted)
            throw new Error("unreachable");
        for (const id of [a.job.id, b.job.id]) {
            expect(meta(id).status).toBe("killed");
            expect(meta(id).reason).toBe("shutdown");
            expect(fs.readdirSync(dir(id)).filter((f) => f.includes(".tmp"))).toEqual([]);
        }
    });
});
