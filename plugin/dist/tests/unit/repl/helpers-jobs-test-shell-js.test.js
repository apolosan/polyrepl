// tests/unit/repl/helpers-jobs-test-shell-js.test.ts
// RF-3291..RF-3296, RNF-3282 — helpers jobs.* and test.run in the JS and shell REPLs.
//
// Rewritten under Restriction 15 exception (b), authorized by the user on 2026-11-20
// (AGENT_STATE.tests_modified): the previous version imported a non-existent
// `buildJsHelpers`, grepped helper SOURCE text and asserted `expect(true).toBe(true)`.
// Every assertion now drives the REAL bridge (src/js/bridge.mjs, src/shell/bridge.mjs)
// against a REAL ledger written by the host JobManager, and checks the host-side
// effect (sentinel file, drained request, job outcome).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { rmrf } from "../../helpers/tmpdir.js";
import { withBridge } from "../../helpers/js-bridge-harness.js";
import { JobManager } from "../../../src/repl/jobs.js";
import { drainJobRequests, queueView } from "../../../src/repl/async-mode.js";
import { ShellSession } from "../../../src/shell/bridge.mjs";
const SHELL_HELPERS = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..", "..", "src", "shell", "helpers");
let root = "";
let jobsDir = "";
let managers = [];
const shells = [];
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-helpers-jobs-"));
    jobsDir = path.join(root, ".agent", "jobs");
    managers = [];
});
afterEach(async () => {
    for (const s of shells.splice(0))
        s.kill("SIGKILL");
    for (const m of managers)
        await m.dispose();
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function mgr() {
    const m = new JobManager({ root, killGraceMs: 50, logger: { warn() { } } });
    managers.push(m);
    return m;
}
async function finishedJob(m, output, exitCode = 0) {
    const res = await m.admit({ kind: "task" });
    if (!res.accepted)
        throw new Error("unreachable");
    await m.complete(res.job.id, { exitCode, output });
    return res.job.id;
}
async function js(code) {
    return withBridge(async (b) => {
        const r = await b.send(code);
        let value;
        try {
            value = JSON.parse(r.payload);
        }
        catch {
            value = undefined;
        }
        return { kind: r.kind, value, payload: r.payload };
    }, { POLYREPL_JOBS_DIR: jobsDir });
}
function shell() {
    const s = new ShellSession({ cwd: root, helpersDirs: [SHELL_HELPERS], defaultTimeoutMs: 10_000 });
    shells.push(s);
    return s;
}
function requests() {
    const dir = path.join(jobsDir, "requests");
    if (!fs.existsSync(dir))
        return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
}
describe("RF-3292: JS helpers.jobs reads the durable ledger", () => {
    it("RF-3292/RF-3294: jobs.list and jobs.output return the host's records and out.log", async () => {
        const m = mgr();
        const id = await finishedJob(m, "job-output-xyz\n");
        const r = await js(`JSON.stringify([helpers.jobs.list().map((j) => [j.id, j.status]), helpers.jobs.output(${JSON.stringify(id)}).output])`);
        expect(r.kind).toBe("OK");
        expect(r.value).toEqual([[[id, "done"]], "job-output-xyz\n"]);
    });
    it("RF-3292: invalid or unknown ids return [null, error] (house contract) instead of touching the filesystem", async () => {
        mgr();
        for (const bad of ["../../etc/passwd", "J1/../../x", "j1", ""]) {
            const r = await js(`JSON.stringify(helpers.jobs.output(${JSON.stringify(bad)}))`);
            expect(r.value, bad).toEqual([null, expect.stringMatching(/invalid job id/)]);
        }
        const missing = await js(`JSON.stringify(helpers.jobs.output("J99"))`);
        expect(missing.value).toEqual([null, expect.stringMatching(/unknown job J99/)]);
    });
});
describe("RF-3293: jobs.ack retires a finished job from [QUEUE]", () => {
    it("RF-3293: JS ack writes the sentinel and the host view drops the job", async () => {
        const m = mgr();
        const id = await finishedJob(m, "x");
        expect((await queueView(m)).completed.map((c) => c.id)).toEqual([id]);
        const r = await js(`JSON.stringify(helpers.jobs.ack(${JSON.stringify(id)}).acked)`);
        expect(r.value).toBe(true);
        expect((await queueView(m)).completed).toEqual([]);
        expect(m.get(id)?.acked).toBe(true);
    });
    it("RF-3293: acking a running job is refused and leaves no sentinel", async () => {
        const m = mgr();
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const r = await js(`JSON.stringify(helpers.jobs.ack(${JSON.stringify(res.job.id)}))`);
        expect(r.value).toEqual([null, expect.stringMatching(/still running/)]);
        expect(fs.existsSync(path.join(m.ledgerPath(res.job.id), "acked"))).toBe(false);
    });
    it("RF-3293: shell jobs_ack retires the job; running jobs are refused", async () => {
        const m = mgr();
        const id = await finishedJob(m, "x");
        const run = await m.admit({ kind: "task" });
        if (!run.accepted)
            throw new Error("unreachable");
        const s = shell();
        expect((await s.execute(`jobs_ack ${id} && echo ok`)).output).toContain("ok");
        const refused = await s.execute(`jobs_ack ${run.job.id} || echo refused`);
        expect(refused.output).toContain("refused");
        expect((await queueView(m)).completed).toEqual([]);
        expect(m.get(run.job.id)?.acked).toBe(false);
    });
});
describe("RF-3295: jobs.wait resolves on the terminal state", () => {
    it("RF-3295: JS wait resolves after the host completes the job", async () => {
        const m = mgr();
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        setTimeout(() => { void m.complete(res.job.id, { exitCode: 0 }); }, 300);
        const r = await js(`JSON.stringify((await helpers.jobs.wait(${JSON.stringify(res.job.id)}, 5000)).status)`);
        expect(r.value).toBe("done");
    });
    it("RF-3295: JS wait rejects after its timeout while the job still runs", async () => {
        const m = mgr();
        const res = await m.admit({ kind: "task" });
        if (!res.accepted)
            throw new Error("unreachable");
        const r = await js(`await helpers.jobs.wait(${JSON.stringify(res.job.id)}, 200)`);
        expect(r.kind).toBe("ERR");
        expect(r.payload).toMatch(/still running after 200 ms/);
    });
    it("RF-3295: shell jobs_wait prints the final record; jobs_output prints record and log", async () => {
        const m = mgr();
        const id = await finishedJob(m, "shell-log-line\n", 2);
        const s = shell();
        expect((await s.execute(`jobs_wait ${id} 2`)).output).toMatch(/"status": "failed"/);
        const out = (await s.execute(`jobs_output ${id}`)).output;
        expect(out).toContain(`"id": "${id}"`);
        expect(out).toContain("shell-log-line");
        expect((await s.execute(`jobs_list`)).output).toContain(`"id": "${id}"`);
    });
});
describe("RF-3291/RF-3296: test.run and jobs.kill are requests the host executes", () => {
    it("RF-3291: JS test.run queues a test the host runs to completion", async () => {
        const m = mgr();
        const r = await js(`JSON.stringify(helpers.test.run("echo from-js-test", "rev-1"))`);
        expect(r.value).toEqual({ queued: true, command: "echo from-js-test", revision: "rev-1" });
        expect(requests()).toEqual([{ op: "test", command: "echo from-js-test", revision: "rev-1" }]);
        await drainJobRequests(m, root);
        const job = m.list()[0];
        expect(job).toMatchObject({ kind: "test", command: "echo from-js-test", revision: "rev-1" });
        await m.wait(job.id);
        expect(fs.readFileSync(path.join(m.ledgerPath(job.id), "out.log"), "utf8")).toContain("from-js-test");
    });
    it("RF-3291: shell test_run escapes quotes and backslashes and refuses control characters", async () => {
        const s = shell();
        const tricky = `printf '%s' "a\\"b\\\\c"`;
        expect((await s.execute(`test_run ${JSON.stringify(tricky)}`)).output).toContain("queued");
        expect(requests()).toEqual([{ op: "test", command: tricky, revision: null }]);
        const bad = await s.execute(`test_run "$(printf 'a\\nb')" || echo refused`);
        expect(bad.output).toContain("refused");
        expect(requests()).toHaveLength(1);
    });
    it("RF-3296: JS jobs.kill on a running test is applied by the host drain", async () => {
        const m = mgr();
        await js(`helpers.test.run("sleep 30")`);
        await drainJobRequests(m, root);
        const id = m.list()[0].id;
        await js(`helpers.jobs.kill(${JSON.stringify(id)})`);
        expect(requests()).toEqual([{ op: "kill", id }]);
        await drainJobRequests(m, root);
        expect(m.get(id)?.status).toBe("killed");
    });
    it("RF-3296: shell jobs_kill on an unknown job writes no request", async () => {
        mgr();
        const out = await shell().execute(`jobs_kill J42 || echo refused`);
        expect(out.output).toContain("refused");
        expect(requests()).toEqual([]);
    });
});
describe("RNF-3282: helper reads stay cheap on a populated ledger", () => {
    it("RNF-3282: jobs.list over 30 records answers within one bridge turn under 300 ms", async () => {
        const m = mgr();
        for (let i = 0; i < 30; i += 1)
            await finishedJob(m, `o${i}`);
        const r = await withBridge(async (b) => {
            const start = Date.now();
            const res = await b.send("helpers.jobs.list().length");
            return { res, ms: Date.now() - start };
        }, { POLYREPL_JOBS_DIR: jobsDir });
        expect(r.res.payload).toBe("30");
        expect(r.ms).toBeLessThan(300);
    });
});
