// RF-SH-030 + audit P-03: atomic write to .agent_state.sh via flock.
// Two concurrent turns must not corrupt the rcfile (parallel-call corruption
// failure mode called out in the audit F-03).
import { describe, expect, it } from "vitest";
import { shellFlockAcquire, shellFlockRelease, shellStateAppend, } from "../../src/shell/bridge.mjs";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { buildStateDumpScript } from "../../src/shell/bridge.mjs";
describe("shell bridge flock atomic lock (RF-SH-030, P-03)", () => {
    it("RF-SH-030a: shellFlockAcquire creates the .lock file and returns the descriptor", () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-flock-"));
        const lockPath = join(dir, ".agent_state.sh.lock");
        const fd = shellFlockAcquire(lockPath);
        expect(fd).toBeGreaterThan(0);
        expect(existsSync(lockPath)).toBe(true);
        shellFlockRelease(fd);
    });
    it("RF-SH-030b: shellFlockAcquire serializes a second writer (no concurrent corruption)", async () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-flock-par-"));
        const lockPath = join(dir, ".agent_state.sh.lock");
        const statePath = join(dir, ".agent_state.sh");
        const fdA = shellFlockAcquire(lockPath);
        let concurrentSeen = false;
        try {
            // While A holds the lock, B should block. Schedule B with a short timeout.
            const blocked = shellFlockAcquire.asyncWithTimeout
                ? shellFlockAcquire.asyncWithTimeout(lockPath, 50)
                : Promise.race([
                    new Promise((res) => setTimeout(() => res("timeout"), 50)),
                    (async () => {
                        const fdB = shellFlockAcquire(lockPath);
                        shellFlockRelease(fdB);
                        return "ok";
                    })(),
                ]);
            const result = await blocked;
            concurrentSeen = result === "ok";
        }
        catch (_e) {
            concurrentSeen = false;
        }
        shellStateAppend(statePath, "AGENT_STATE=(foo=1)\n", fdA);
        shellFlockRelease(fdA);
        expect(concurrentSeen).toBe(false);
        expect(readFileSync(statePath, "utf8")).toContain("foo=1");
    });
    it("RF-SH-030c: shellFlockRelease is idempotent", () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-flock-idem-"));
        const lockPath = join(dir, ".agent_state.sh.lock");
        const fd = shellFlockAcquire(lockPath);
        shellFlockRelease(fd);
        // releasing again must not throw (best-effort closing)
        expect(() => shellFlockRelease(fd)).not.toThrow();
    });
    it("RF-SH-030d: parallel bash writers never corrupt the snapshot (atomic rename + flock)", async () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-flock-par-bash-"));
        const statePath = join(dir, ".agent_state.sh");
        const dump = buildStateDumpScript(statePath);
        const writers = Array.from({ length: 5 }, (_, i) => new Promise((resolve) => {
            const child = spawn("bash", [
                "--noprofile",
                "--norc",
                "-c",
                `declare -A AGENT_STATE; AGENT_STATE[k${i}]=v${i}; ${dump}`,
            ], { stdio: "ignore" });
            child.on("exit", (code) => resolve(code ?? -1));
        }));
        const codes = await Promise.all(writers);
        expect(codes.every((c) => c === 0)).toBe(true);
        const content = readFileSync(statePath, "utf8");
        // The file is always a complete, sourceable snapshot (never a partial write).
        expect(content).toContain("declare -A AGENT_STATE=");
        expect(content.split("declare -A AGENT_STATE=").length - 1).toBe(1);
    });
});
