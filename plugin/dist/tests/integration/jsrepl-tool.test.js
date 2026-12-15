// RF-794/RF-795/RF-796/RF-797 (+ RF-784 session pool, RF-767 persistence):
// the jsrepl delegate must execute REAL turns through ReplSession + JsBackend.
// Primary regression guard for the field report:
//   "polyrepl / JSREPL: turn failed: session.runTurn is not a function"
// (the delegate called a nonexistent session API and never started a session).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { polyreplTool, rememberLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";
let tmpDir;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-tool-"));
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(tmpDir);
    resetLiveLanguageForTests();
});
afterEach(() => {
    killAllJsReplForTests();
    resetLiveLanguageForTests();
    rmrf(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
async function run(code, timeoutMs, signal) {
    const params = timeoutMs === undefined ? { code } : { code, timeout_ms: timeoutMs };
    return (await jsreplTool.execute("jsrepl-call", params, signal, undefined, {
        cwd: tmpDir,
    }));
}
const textOf = (r) => r.content.map((c) => c.text).join("\n");
const snapshotPath = () => path.join(tmpDir, ".agent", "snapshots", "agent_state.js");
describe("RF-797: jsreplTool executes through the session (no session.runTurn)", () => {
    it("RF-797: runs JavaScript and returns console output without the reported failure", async () => {
        const r = await run('console.log("hello-js")');
        const text = textOf(r);
        expect(text).not.toContain("session.runTurn is not a function");
        expect(text).not.toContain("turn failed");
        expect(text).toContain("hello-js");
        expect(r.details.ok).toBe(true);
        expect(r.details.status).toBe("ok");
        expect(r.details.polyreplLanguage).toBe("js");
    });
    it("RF-797: renders the value of the last expression (print-gating, RF-776 parity)", async () => {
        const r = await run("6 * 7");
        expect(textOf(r)).toContain("42");
        expect(r.details.ok).toBe(true);
    });
    it("RF-780: top-level await executes and its value is rendered", async () => {
        const r = await run("await Promise.resolve(71)");
        expect(textOf(r)).toContain("71");
        expect(r.details.ok).toBe(true);
    });
    it("RF-797: honors timeout_ms and reports the timeout without killing the tool", async () => {
        const r = await run("while (true) {}", 700);
        expect(r.details.status).toBe("error");
        expect(textOf(r)).toMatch(/timed out/);
        // RF-04 parity: the session respawns after a hard timeout.
        const alive = await run("'alive-after-timeout'");
        expect(textOf(alive)).toContain("alive-after-timeout");
        expect(alive.details.ok).toBe(true);
    });
    it("RF-09/RF-778: an abort signal cancels the turn instead of hanging", async () => {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 150);
        const r = await run("while (true) {}", undefined, ac.signal);
        clearTimeout(timer);
        expect(r.details.status).toBe("error");
        expect(textOf(r)).toMatch(/abort/i);
    });
    it("RF-777: oversized output is truncated at the shared cap with a full-output file", async () => {
        const r = await run('console.log("a".repeat(70000))');
        expect(r.details.ok).toBe(true);
        expect(r.details.truncated).toBe(true);
        const full = path.join(tmpDir, ".agent", "last-full-output.log");
        expect(fs.existsSync(full)).toBe(true);
        expect(textOf(r).length).toBeLessThan(70000);
    });
});
describe("RF-795: session-level JS pipeline (spawn bridge, JSREPL framing, snapshots)", () => {
    it("RF-795/RF-767: AGENT_STATE persists across two turns in the same session", async () => {
        const first = await run("AGENT_STATE.jsCounter = 41");
        expect(first.details.ok).toBe(true);
        const second = await run("String(AGENT_STATE.jsCounter + 1)");
        expect(textOf(second)).toContain("42");
    });
    it("RF-795/RF-768: snapshot is dumped to .agent/snapshots/agent_state.js and restored after restart", async () => {
        const wrote = await run("AGENT_STATE.jsRestored = 'from-snapshot'");
        expect(wrote.details.ok).toBe(true);
        expect(fs.existsSync(snapshotPath())).toBe(true);
        expect(fs.readFileSync(snapshotPath(), "utf8")).toContain("AGENT_STATE=");
        killAllJsReplForTests(); // full session restart: only the snapshot survives
        const read = await run("AGENT_STATE.jsRestored");
        expect(textOf(read)).toContain("from-snapshot");
        expect(read.details.ok).toBe(true);
    });
    it("RF-775: a thrown runtime error is reported and the bridge survives the failed turn", async () => {
        const failed = await run("throw new Error('boom-js')");
        expect(textOf(failed)).toContain("boom-js");
        expect(failed.details.status).toBe("error");
        const next = await run("'still-alive'");
        expect(textOf(next)).toContain("still-alive");
        expect(next.details.ok).toBe(true);
    });
    it("RF-775: a syntax error is reported without crashing the delegate", async () => {
        const failed = await run("function (");
        expect(failed.details.status).toBe("error");
        const next = await run("'post-syntax'");
        expect(textOf(next)).toContain("post-syntax");
    });
});
describe("RF-796: polyrepl end-to-end routing (the reported field path)", () => {
    it("RF-796/RF-797: a polyrepl call with the js hint executes JS instead of 'session.runTurn'", async () => {
        rememberLanguage("js", tmpDir);
        const r = (await polyreplTool.execute("polyrepl-js-e2e", { code: 'console.log("polyrepl-js-e2e")' }, undefined, undefined, { cwd: tmpDir }));
        const text = textOf(r);
        expect(text).not.toContain("session.runTurn is not a function");
        expect(text).not.toContain("turn failed");
        expect(text).toContain("polyrepl-js-e2e");
        expect(r.details.polyreplLanguage).toBe("js");
    });
});
