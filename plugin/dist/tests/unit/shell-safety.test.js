// tests/unit/shell-safety.test.ts
// SHREPL safety gate (RF-SH-020/021 + audit P-07 indirect vectors).
// Pattern + explicit confirmation; blocking is enforced by ShellSession.execute
// BEFORE the snippet reaches bash.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ShellSession, classifyShellRisk, shellUnsafeConfirmed, classifyShellFailure } from "../../src/shell/bridge.mjs";
describe("classifyShellRisk (RF-SH-020/021 + P-07)", () => {
    it("RF-SH-020a: `rm -rf <dir>` is classified risky", () => {
        expect(classifyShellRisk("rm -rf /tmp/non-empty-dir").risky).toBe(true);
    });
    it("RF-SH-020b: `rm -r`, `rm -fr` and `rm --recursive` are risky", () => {
        expect(classifyShellRisk("rm -r build").risky).toBe(true);
        expect(classifyShellRisk("rm -fr build").risky).toBe(true);
        expect(classifyShellRisk("rm --recursive build").risky).toBe(true);
    });
    it("RF-SH-021: `rm -f <file>` (non-recursive) is NOT risky", () => {
        expect(classifyShellRisk("rm -f /tmp/foo").risky).toBe(false);
    });
    it("RF-SH-034..037 (P-07): indirect bypass vectors are all classified risky", () => {
        expect(classifyShellRisk("find / -name x -delete").risky).toBe(true);
        expect(classifyShellRisk("python3 -c \"import shutil; shutil.rmtree('/')\"").risky).toBe(true);
        expect(classifyShellRisk("awk 'BEGIN{system(\"rm -rf /tmp/x\")}'").risky).toBe(true);
        expect(classifyShellRisk("dd if=/dev/zero of=/dev/sda bs=1M").risky).toBe(true);
    });
    it("RF-SH-020c: mkfs / fork bomb / chmod 777 / / raw-device redirect are risky", () => {
        expect(classifyShellRisk("mkfs.ext4 /dev/sda1").risky).toBe(true);
        expect(classifyShellRisk(":(){ :|:& };:").risky).toBe(true);
        expect(classifyShellRisk("chmod -R 777 /").risky).toBe(true);
        expect(classifyShellRisk("echo x > /dev/sda").risky).toBe(true);
    });
    it("benign commands are not risky (no false positives for common work)", () => {
        expect(classifyShellRisk("ls -la /tmp").risky).toBe(false);
        expect(classifyShellRisk("git status").risky).toBe(false);
        expect(classifyShellRisk("npm install").risky).toBe(false);
        expect(classifyShellRisk("rm -f /tmp/one-file.txt").risky).toBe(false);
    });
    it("shellUnsafeConfirmed honors the per-turn confirmation env contract", () => {
        expect(shellUnsafeConfirmed({ __polyrepl_unsafe_confirm__: "1" })).toBe(true);
        expect(shellUnsafeConfirmed({ POLYREPL_UNSAFE_CONFIRM: "1" })).toBe(true);
        expect(shellUnsafeConfirmed({})).toBe(false);
    });
});
describe("classifyShellFailure (RF-SH-026 JEV DEGRADED signal)", () => {
    it("maps 'command not found' to DEGRADED with the failing command", () => {
        const r = classifyShellFailure("bash: line 1: definitely-not-here: command not found\n", 127);
        expect(r.degraded).toBe(true);
        expect(r.reason).toContain("DEGRADED");
        expect(r.reason).toContain("command not found");
        expect(r.reason).toContain("definitely-not-here");
    });
    it("maps path/permission and syntax errors to DEGRADED", () => {
        expect(classifyShellFailure("cat: /nope: No such file or directory\n", 1).degraded).toBe(true);
        expect(classifyShellFailure("bash: -c: line 1: syntax error near unexpected token `fi'\n", 2).degraded).toBe(true);
    });
    it("does NOT degrade benign output or a plain nonzero exit", () => {
        expect(classifyShellFailure("hello world\n", 0)).toEqual({ degraded: false, exitCode: 0 });
        expect(classifyShellFailure("no match found\n", 1).degraded).toBe(false);
        expect(classifyShellFailure("", 0).degraded).toBe(false);
    });
});
describe("ShellSession safety gate enforcement (RF-SH-020/021)", () => {
    const live = [];
    function makeSession() {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-safety-"));
        const session = new ShellSession({ cwd: dir, defaultTimeoutMs: 5000 });
        live.push(session);
        return { session, dir };
    }
    afterEach(() => {
        for (const s of live)
            s.kill("SIGKILL");
        live.length = 0;
    });
    it("RF-SH-020: a risky snippet is blocked before bash runs it", async () => {
        const { session, dir } = makeSession();
        const victim = join(dir, "victim");
        // Create the victim directory with a file so a real rm -rf would destroy it.
        await session.execute("mkdir -p victim && touch victim/keep");
        const blocked = await session.execute(`rm -rf ${victim}`);
        expect(blocked.ok).toBe(false);
        expect(blocked.error).toMatch(/safety gate/i);
        expect(existsSync(join(victim, "keep"))).toBe(true);
    });
    it("RF-SH-021: a non-recursive single-file removal is allowed", async () => {
        const { session, dir } = makeSession();
        const target = join(dir, "one.txt");
        await session.execute(`touch ${target}`);
        const r = await session.execute(`rm -f ${target}`);
        expect(r.ok).toBe(true);
        expect(existsSync(target)).toBe(false);
    });
    it("RF-SH-020d: allowUnsafe=true bypasses the gate for a confirmed turn", async () => {
        const { session, dir } = makeSession();
        const victim = join(dir, "victim2");
        await session.execute(`mkdir -p ${victim} && touch ${victim}/gone`);
        const r = await session.execute(`rm -rf ${victim}`, { allowUnsafe: true });
        expect(r.ok).toBe(true);
        expect(existsSync(join(victim, "gone"))).toBe(false);
    });
});
