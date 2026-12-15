import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
// RF-43: process-management helper pack. Real background processes (sleep), always killed.
// @slow: real subprocesses + polling — legitimate process-management integration case.
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-hproc-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    // kill any stray sleeps: they escape the session process tree
    try {
        session?.execute(`
local ps, _ = proc.list()
for _, p in ipairs(ps or {}) do
  if p.cmd:find("sleep") then proc.kill(p.pid) end
end
`, { timeoutMs: 3000 });
    }
    catch { /* teardown best-effort */ }
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 8000 });
describe("proc pack (RF-43)", () => {
    it("RF-43: proc.start returns a numeric pid and proc.is_alive reflects reality", async () => {
        const r = await run('local pid, err = proc.start("sleep 5")\n' +
            'return tostring(pid ~= nil and type(pid) == "number"), tostring(err == nil),\n' +
            '       tostring(proc.is_alive(pid) == true)');
        expect(r.ok && r.returns.slice(0, 2)).toEqual(["true", "true"]);
        expect(r.ok && r.returns[2]).toEqual("true");
    });
    it("RF-43: proc.kill terminates a started process (poll until dead)", async () => {
        const r = await run('local pid = proc.start("sleep 30")\n' +
            'local k, kerr = proc.kill(pid)\n' +
            'local dead = false\nfor _ = 1, 50 do if not proc.is_alive(pid) then dead = true break end proc.sleep_ms(20) end\n' +
            'return tostring(k == true and kerr == nil), tostring(dead)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-43: proc.list() includes a running process with pid and command", async () => {
        const r = await run('local pid = proc.start("sleep 7")\n' +
            'local procs, err = proc.list()\n' +
            'local found = false\nfor _, p in ipairs(procs or {}) do if p.pid == pid then found = true end end\n' +
            'return tostring(err == nil and type(procs) == "table" and #procs > 0), tostring(found)');
        expect(r.ok && r.returns).toEqual(["true", "true"]);
    });
    it("RF-43: proc.wait reports exited for a killed process and timeout for a live one", async () => {
        const r = await run('local pid = proc.start("sleep 30")\n' +
            'local e1, e1err = proc.wait(pid, 1)\n' +
            'local aliveAfterTimeout = proc.is_alive(pid)\n' +
            'proc.kill(pid)\n' +
            'local e2, e2err = proc.wait(pid, 3)\n' +
            'return tostring(e1err ~= nil and e1err:find("timeout") ~= nil), tostring(aliveAfterTimeout == true),\n' +
            '       tostring(e2err == nil and e2 == true)');
        expect(r.ok && r.returns.slice(0, 2)).toEqual(["true", "true"]);
        expect(r.ok && r.returns[2]).toEqual("true");
    });
    it("RF-43: is_alive on a nonexistent pid is false, never an error", async () => {
        const r = await run('return tostring(proc.is_alive(999999) == false)');
        expect(r.ok && r.returns).toEqual(["true"]);
    });
});
