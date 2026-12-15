// tests/integration/jobs-handoff.test.ts
// RF-3261 — the lane writes its own terminal record for shell and JS.
//
// When the synchronous window expires the running interpreter process becomes the
// job lane: the host no longer owns its output pipe, so the lane itself records
// the outcome. These cases EXECUTE the emitted snippet with the real `sh` and the
// real `node`, because quoting a JSON payload into a shell program is exactly the
// kind of code that passes a string assertion and fails in production.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rmrf } from "../helpers/tmpdir.js";
import { buildJobHandoff } from "../../src/repl/jobs.js";
let root = "";
let ledger = "";
beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-jobs-handoff-"));
    // A path that punishes naive quoting: a space and an apostrophe.
    ledger = path.join(root, "jobs dir's");
    fs.mkdirSync(ledger, { recursive: true });
});
afterAll(() => {
    rmrf(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
function runShell(snippet, rc, opts = {}) {
    const program = `${opts.strict ? "set -eu\n" : ""}__polyrepl_rc=${rc}\n${snippet}\n`;
    const out = spawnSync("sh", ["-c", program], { encoding: "utf8", timeout: 15000 });
    return { status: out.status ?? -1, stderr: out.stderr ?? "" };
}
function runNode(snippet, rc) {
    const preamble = "globalThis.AGENT_STATE = { keep: 1, jobs: { J1: { note: 'lane', count: 2 } }, other: { x: 1 } };\n" +
        (rc === null ? "" : `globalThis.__POLYREPL_TURN_RC = ${rc};\n`);
    const out = spawnSync("node", ["-e", preamble + snippet], { encoding: "utf8", timeout: 15000 });
    return { status: out.status ?? -1, stderr: out.stderr ?? "" };
}
function readStatus(jobId) {
    return JSON.parse(fs.readFileSync(path.join(ledger, jobId, "status.json"), "utf8"));
}
function tempResidue(jobId) {
    const d = path.join(ledger, jobId);
    if (!fs.existsSync(d))
        return [];
    return fs.readdirSync(d).filter((f) => f.includes(".tmp"));
}
describe("RF-3261: the shell lane records its own outcome", () => {
    it("RF-3261: exit 0 writes a complete status.json", () => {
        const snippet = buildJobHandoff("shell", { jobId: "J1", ledgerDir: ledger });
        expect(runShell(snippet, "0").status).toBe(0);
        const status = readStatus("J1");
        expect(status.id).toBe("J1");
        expect(status.exitCode).toBe(0);
        expect(Number.isNaN(Date.parse(status.finishedAt))).toBe(false);
        expect(tempResidue("J1")).toEqual([]);
    });
    it("RF-3261: a non-zero turn rc is preserved", () => {
        const snippet = buildJobHandoff("shell", { jobId: "J2", ledgerDir: ledger });
        expect(runShell(snippet, "7").status).toBe(0);
        expect(readStatus("J2").exitCode).toBe(7);
    });
    it("RF-3261: a non-numeric rc degrades to failure instead of corrupting the JSON", () => {
        const snippet = buildJobHandoff("shell", { jobId: "J3", ledgerDir: ledger });
        expect(runShell(snippet, '"oops"').status).toBe(0);
        expect(readStatus("J3").exitCode).toBe(1);
    });
    it("RF-3261: the snippet is safe under set -eu and in a quoted directory", () => {
        const snippet = buildJobHandoff("shell", { jobId: "J4", ledgerDir: ledger });
        const res = runShell(snippet, "0", { strict: true });
        expect(res.status).toBe(0);
        expect(res.stderr).toBe("");
        expect(readStatus("J4").id).toBe("J4");
    });
    it("RF-3261: running the snippet twice keeps the last record and no temp file", () => {
        const snippet = buildJobHandoff("shell", { jobId: "J5", ledgerDir: ledger });
        runShell(snippet, "0");
        const first = readStatus("J5");
        runShell(snippet, "4");
        const second = readStatus("J5");
        expect(second.exitCode).toBe(4);
        expect(second.finishedAt >= first.finishedAt).toBe(true);
        expect(tempResidue("J5")).toEqual([]);
    });
});
describe("RF-3261: the JS lane records its outcome and only its own namespace", () => {
    it("RF-3261: the turn rc becomes the recorded exit code", () => {
        const snippet = buildJobHandoff("js", { jobId: "J1", ledgerDir: ledger });
        expect(runNode(snippet, 3).status).toBe(0);
        expect(readStatus("J1").exitCode).toBe(3);
        expect(tempResidue("J1")).toEqual([]);
    });
    it("RF-3261: without a turn rc the record falls back to zero", () => {
        const snippet = buildJobHandoff("js", { jobId: "J2", ledgerDir: ledger });
        expect(runNode(snippet, null).status).toBe(0);
        expect(readStatus("J2").exitCode).toBe(0);
    });
    it("RF-3261: state.json carries jobs[id] and nothing else from AGENT_STATE", () => {
        const snippet = buildJobHandoff("js", { jobId: "J1", ledgerDir: ledger });
        runNode(snippet, 0);
        const state = JSON.parse(fs.readFileSync(path.join(ledger, "J1", "state.json"), "utf8"));
        expect(state).toEqual({ jobs: { J1: { note: "lane", count: 2 } } });
        expect(JSON.stringify(state)).not.toContain("keep");
    });
    it("RF-3261: a lane without a namespace writes no state.json but still records status", () => {
        const snippet = buildJobHandoff("js", { jobId: "J9", ledgerDir: ledger });
        runNode(snippet, 0);
        expect(readStatus("J9").exitCode).toBe(0);
        expect(fs.existsSync(path.join(ledger, "J9", "state.json"))).toBe(false);
    });
    it("RF-3261: a quoted ledger directory survives the JS round trip", () => {
        const quoted = path.join(root, "dir with ' and \" quote");
        const snippet = buildJobHandoff("js", { jobId: "J6", ledgerDir: quoted });
        expect(runNode(snippet, 0).status).toBe(0);
        expect(JSON.parse(fs.readFileSync(path.join(quoted, "J6", "status.json"), "utf8")).id).toBe("J6");
    });
});
describe("RF-3261: the handoff refuses what it cannot do", () => {
    it("RF-3261: an unsupported language is an explicit error naming the language", () => {
        expect(() => buildJobHandoff("lua", { jobId: "J1", ledgerDir: ledger })).toThrow(/lua/);
        expect(() => buildJobHandoff("python", { jobId: "J1", ledgerDir: ledger })).toThrow(/python/);
    });
    it("RF-3261: a job id that is not a ledger identifier is rejected", () => {
        for (const jobId of ["J1; rm -rf /", "J1'", "$(touch x)", ""]) {
            expect(() => buildJobHandoff("shell", { jobId, ledgerDir: ledger })).toThrow(/jobId/);
        }
    });
    it("RF-3261: a missing ledger directory is an error, not a silent no-op", () => {
        expect(() => buildJobHandoff("shell", { jobId: "J1", ledgerDir: "" })).toThrow(/ledgerDir/);
    });
});
