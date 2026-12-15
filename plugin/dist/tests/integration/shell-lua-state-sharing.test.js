// tests/integration/shell-lua-state-sharing.test.ts
// RF-XLANG-02: end-to-end proof that a key registered in AGENT_STATE under
// SHREPL is recoverable/modifiable from LUAREPL and vice versa, through the
// canonical `.agent/snapshots/agent_state.json` map. Real bash + real Lua
// subprocesses (no mocks of the layer under test). TDD: authored before the
// bridge implementation existed.
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ShellSession } from "../../src/shell/bridge.mjs";
import { ReplSession } from "../../src/repl/session.js";
const dirs = [];
const live = [];
let lua = null;
function makeDir() {
    const dir = mkdtempSync(join(tmpdir(), "shrepl-lua-share-"));
    dirs.push(dir);
    return dir;
}
function makeShell(dir) {
    const session = new ShellSession({
        cwd: dir,
        statePath: join(dir, ".agent", "snapshots", "agent_state.sh"),
        defaultTimeoutMs: 5000,
    });
    live.push(session);
    return session;
}
function sharedJson(dir) {
    return JSON.parse(readFileSync(join(dir, ".agent", "snapshots", "agent_state.json"), "utf8"));
}
afterEach(() => {
    for (const s of live)
        s.kill("SIGKILL");
    live.length = 0;
    lua?.kill();
    lua = null;
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
});
// @slow: real subprocess integration (bash + lua). Legitimate spawn cost.
describe("SHREPL <-> LUAREPL shared AGENT_STATE (RF-XLANG-02)", () => {
    it("RF-XLANG-02: a key registered in SHREPL is readable from a fresh LUAREPL session", async () => {
        const dir = makeDir();
        const shell = makeShell(dir);
        const set = await shell.execute('AGENT_STATE[shell_registered]="registered-in-shrepl"');
        expect(set.ok, set.error).toBe(true);
        shell.kill("SIGKILL");
        lua = await ReplSession.start({ projectRoot: dir });
        const r = await lua.execute('return tostring(AGENT_STATE["shell_registered"])', { timeoutMs: 8000 });
        expect(r.ok, r.ok ? "" : r.error).toBe(true);
        expect(r.ok ? r.returns?.[0] : "").toBe("registered-in-shrepl");
    }, 60_000);
    it("RF-XLANG-02: a key registered in LUAREPL is readable from a fresh SHREPL session", async () => {
        const dir = makeDir();
        lua = await ReplSession.start({ projectRoot: dir });
        const set = await lua.execute('AGENT_STATE["lua_registered"] = "registered-in-luarepl"', { timeoutMs: 8000 });
        expect(set.ok, set.ok ? "" : set.error).toBe(true);
        await lua.persistSnapshot({ timeoutMs: 8000 });
        lua.kill();
        lua = null;
        const shell = makeShell(dir);
        const r = await shell.execute('printf "got=%s" "${AGENT_STATE[lua_registered]}"');
        expect(r.ok, r.error).toBe(true);
        expect(r.output).toBe("got=registered-in-luarepl");
    }, 60_000);
    it("RF-XLANG-02: a live SHREPL session sees a LUAREPL key without respawn and preserves both keys", async () => {
        const dir = makeDir();
        const shell = makeShell(dir);
        await shell.execute('AGENT_STATE[shell_a]="A"');
        lua = await ReplSession.start({ projectRoot: dir });
        await lua.execute('AGENT_STATE["lua_b"] = "B"', { timeoutMs: 8000 });
        await lua.persistSnapshot({ timeoutMs: 8000 });
        lua.kill();
        lua = null;
        // No restart: the very next shell turn must see the Lua key.
        const r = await shell.execute('printf "b=%s" "${AGENT_STATE[lua_b]}"');
        expect(r.output).toBe("b=B");
        // The write-back merges: the shell key survives the Lua dump and the Lua key survives the shell turn.
        expect(sharedJson(dir)).toMatchObject({ shell_a: "A", lua_b: "B" });
    }, 90_000);
    it("RF-XLANG-02: structured values cross the boundary in both directions (Lua table <-> JSON object)", async () => {
        const dir = makeDir();
        lua = await ReplSession.start({ projectRoot: dir });
        await lua.execute('AGENT_STATE["lua_cfg"] = { n = 7, tag = "x" }', { timeoutMs: 8000 });
        await lua.persistSnapshot({ timeoutMs: 8000 });
        lua.kill();
        lua = null;
        const shell = makeShell(dir);
        const seen = await shell.execute('printf "%s" "${AGENT_STATE[lua_cfg]}"');
        expect(seen.output).toBe('{"n":7,"tag":"x"}');
        // Shell writes a JSON object under a new key...
        const set = await shell.execute(`AGENT_STATE[shell_cfg]='{"flag":true}'`);
        expect(set.ok, set.error).toBe(true);
        shell.kill("SIGKILL");
        // ...and a fresh Lua session reads it as a real table.
        lua = await ReplSession.start({ projectRoot: dir });
        const r = await lua.execute('return type(AGENT_STATE.shell_cfg), tostring(AGENT_STATE.shell_cfg.flag), tostring(AGENT_STATE.lua_cfg.n)', { timeoutMs: 8000 });
        expect(r.ok, r.ok ? "" : r.error).toBe(true);
        expect(r.ok ? r.returns : []).toEqual(["table", "true", "7"]);
        expect(existsSync(join(dir, ".agent", "snapshots", "agent_state.sh"))).toBe(true);
    }, 90_000);
});
