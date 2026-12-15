// tests/unit/shell-session.test.ts
// SHREPL session battery: RF-SH-009..019 (+RF-SH-010 restart, P-05/RF-SH-032,
// audit P-08 shopt round-trip). The ShellSession is the production runtime for
// the `shellrepl` tool; spawnShellSync (one-shot) stays covered by
// tests/integration/shell-bridge-spawn.test.ts.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ShellSession } from "../../src/shell/bridge.mjs";
const live = [];
function makeSession(overrides = {}) {
    const dir = mkdtempSync(join(tmpdir(), "shrepl-session-"));
    const session = new ShellSession({
        cwd: dir,
        statePath: join(dir, ".agent_state.sh"),
        defaultTimeoutMs: 5000,
        ...overrides,
    });
    live.push(session);
    return { session, dir };
}
afterEach(() => {
    for (const s of live)
        s.kill("SIGKILL");
    live.length = 0;
});
describe("ShellSession stateful REPL (RF-SH-009..019)", () => {
    it("RF-SH-011: a plain variable assignment persists to the next turn", async () => {
        const { session } = makeSession();
        const a = await session.execute("FOO=bar");
        expect(a.ok).toBe(true);
        const b = await session.execute("echo value=$FOO");
        expect(b.output).toBe("value=bar");
    });
    it("RF-SH-012: a function defined on turn N is callable on turn N+1", async () => {
        const { session } = makeSession();
        await session.execute("greet() { echo hi-$1; }");
        const r = await session.execute("greet bob");
        expect(r.output).toBe("hi-bob");
    });
    it("RF-SH-013: an alias defined on turn N expands on turn N+1 (expand_aliases)", async () => {
        const { session } = makeSession();
        const def = await session.execute('alias ll="echo ALIASED"');
        expect(def.ok).toBe(true);
        const use = await session.execute("ll");
        expect(use.output).toBe("ALIASED");
    });
    it("RF-SH-014: cwd persists across turns", async () => {
        const { session } = makeSession();
        await session.execute("cd /tmp");
        const r = await session.execute("pwd");
        expect(r.output.trim()).toBe("/tmp");
    });
    it("RF-SH-015: heredoc input executes with its full body", async () => {
        const { session } = makeSession();
        const r = await session.execute("cat <<'EOF'\nline-one\nline-two\nEOF");
        expect(r.output).toBe("line-one\nline-two");
    });
    it("RF-SH-033: a 50-line heredoc with quotes, variables and escapes round-trips intact", async () => {
        const { session } = makeSession();
        const lines = Array.from({ length: 50 }, (_, i) => `line-${i} "double" 'single' $var \\ backslash`);
        const r = await session.execute("cat <<'HEREDOC_EOF'\n" + lines.join("\n") + "\nHEREDOC_EOF");
        expect(r.output).toBe(lines.join("\n"));
    });
    it("memory guard: retained output is capped (the sentinel still resolves and the session survives)", async () => {
        const { session } = makeSession({ maxOutputBytes: 512 });
        const r = await session.execute("printf 'x%.0s' $(seq 1 5000); echo; echo done");
        expect(r.ok).toBe(true);
        expect(r.outputTruncated).toBe(true);
        expect(r.output.length).toBeLessThanOrEqual(512);
        expect((await session.execute("echo after-cap")).output).toBe("after-cap");
    });
    it("RF-SH-016: line continuation joins a multi-line command", async () => {
        const { session } = makeSession();
        const r = await session.execute("echo a \\\n b");
        expect(r.output.replace(/\s+/g, " ").trim()).toBe("a b");
    });
    it("RF-SH-017: empty input is a no-op and the session keeps working", async () => {
        const { session } = makeSession();
        const empty = await session.execute("   ");
        expect(empty.skipped).toBe(true);
        expect(empty.output).toBe("");
        const next = await session.execute("echo alive");
        expect(next.output).toBe("alive");
    });
    it("RF-SH-018: a timeout returns a policy error and the next turn respawns cleanly", async () => {
        const { session } = makeSession({ defaultTimeoutMs: 400 });
        const t0 = Date.now();
        const timedOut = await session.execute("sleep 30; echo never");
        expect(timedOut.ok).toBe(false);
        expect(timedOut.timedOut).toBe(true);
        expect(timedOut.error).toMatch(/timed out/i);
        expect(Date.now() - t0).toBeLessThan(5000);
        const next = await session.execute("echo after-timeout");
        expect(next.ok).toBe(true);
        expect(next.output).toBe("after-timeout");
    });
    it("RF-SH-019: exit 0 shuts the session down gracefully and keeps the last snapshot", async () => {
        const { session } = makeSession();
        const r = await session.execute("echo before-exit; exit 0");
        expect(r.ok).toBe(true);
        expect(r.shutdown).toBe(true);
        expect(r.output).toBe("before-exit");
    });
    it("RF-SH-009: user stderr is merged into the turn output", async () => {
        const { session } = makeSession();
        const r = await session.execute("echo out; echo err >&2");
        expect(r.output).toContain("out");
        expect(r.output).toContain("err");
    });
    it("RF-SH-010: AGENT_STATE survives a full session restart via the snapshot", async () => {
        const { session: first, dir } = makeSession();
        await first.execute("AGENT_STATE[topic]=persisted");
        first.kill("SIGKILL");
        const second = new ShellSession({ cwd: dir, statePath: join(dir, ".agent_state.sh"), defaultTimeoutMs: 5000 });
        live.push(second);
        const r = await second.execute("echo got=${AGENT_STATE[topic]}");
        expect(r.output).toBe("got=persisted");
        expect(r.keys).toContain("topic");
    });
    it("audit P-08: shopt options round-trip through the snapshot", async () => {
        const { session: first, dir } = makeSession();
        await first.execute("shopt -s globstar");
        first.kill("SIGKILL");
        const second = new ShellSession({ cwd: dir, statePath: join(dir, ".agent_state.sh"), defaultTimeoutMs: 5000 });
        live.push(second);
        const r = await second.execute("shopt -p globstar");
        expect(r.output).toContain("shopt -s globstar");
    });
    it("audit P-08b: set -o options, functions and aliases survive a restart", async () => {
        const { session: first, dir } = makeSession();
        await first.execute('set -o pipefail; shrepl_fn() { echo fn-$1; }; alias shrepl_al="echo aliased"');
        first.kill("SIGKILL");
        const second = new ShellSession({ cwd: dir, statePath: join(dir, ".agent_state.sh"), defaultTimeoutMs: 5000 });
        live.push(second);
        expect((await second.execute("set -o | grep pipefail")).output).toContain("on");
        expect((await second.execute("shrepl_fn x")).output).toBe("fn-x");
        expect((await second.execute("shrepl_al")).output).toBe("aliased");
    });
    it("RF-SH-022: secrets injected via env never reach the live shell", async () => {
        const { session } = makeSession({
            env: { OPENAI_TOKEN: "sk-live-secret", PATH: process.env.PATH, HOME: process.env.HOME },
        });
        const r = await session.execute("echo token=${OPENAI_TOKEN:-unset}");
        expect(r.output).toBe("token=unset");
    });
    it("RF-SH-032: the pid file is written while alive and removed on kill", async () => {
        const { session, dir } = makeSession();
        await session.execute("true");
        const pidFile = join(dir, ".agent_state.sh.bash.pid");
        expect(existsSync(pidFile)).toBe(true);
        const info = JSON.parse(readFileSync(pidFile, "utf8"));
        expect(info.pid).toBeGreaterThan(0);
        session.kill("SIGKILL");
        expect(existsSync(pidFile)).toBe(false);
    });
    it("P-05 recovery: a stale pid file left by a dead process is ignored and replaced", async () => {
        const { session, dir } = makeSession();
        const pidFile = join(dir, ".agent_state.sh.bash.pid");
        await session.execute("true");
        session.kill("SIGKILL");
        // Simulate a stale record from a crashed process, then boot a NEW session.
        writeFileSync(pidFile, JSON.stringify({ pid: 999999, startedAt: "2000-01-01T00:00:00Z" }));
        const second = new ShellSession({ cwd: dir, statePath: join(dir, ".agent_state.sh"), defaultTimeoutMs: 5000 });
        live.push(second);
        const r = await second.execute("echo reaped");
        expect(r.ok).toBe(true);
        expect(r.output).toBe("reaped");
    });
});
