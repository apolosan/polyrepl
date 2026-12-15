// RF-SH-006 + RF-SH-008 + RF-SH-022: real bash subprocess via the bridge.
// - spawn works without errors;
// - sentinel protocol survives a successful turn (echo);
// - secrets in env never reach the shell (RF-SH-022 = P-02 live verified).
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnShellSync } from "../../src/shell/bridge.mjs";
describe("integration: shell bridge real bash (RF-SH-006/008/022)", () => {
    it("RF-SH-006: spawnShellSync('echo SMOKE_SHREPL_OK') returns the printed token", () => {
        const out = spawnShellSync("echo SMOKE_SHREPL_OK", {
            secrets: { OPENAI_TOKEN: "sk-secret-should-not-leak" },
        });
        expect(out.stdout.trim()).toBe("SMOKE_SHREPL_OK");
    });
    it("RF-SH-008 + RF-SH-022: secret env vars never enter the spawned bash (live proof)", () => {
        const out = spawnShellSync("env | sort", {
            secrets: { OPENAI_TOKEN: "sk-LIVE-LEAK-TEST" },
        });
        expect(out.stdout).not.toContain("sk-LIVE-LEAK-TEST");
        expect(out.stdout).not.toContain("OPENAI_TOKEN");
    });
    it("RF-SH-006b: AGENT_STATE persists across spawnShellSync calls through the state file", () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-oneshot-"));
        const stateFile = join(dir, ".agent_state.sh");
        const a = spawnShellSync("AGENT_STATE[k]=hello; echo set", { statePath: stateFile });
        expect(a.exitCode).toBe(0);
        expect(readFileSync(stateFile, "utf8")).toContain("declare -A AGENT_STATE");
        const b = spawnShellSync("echo state=${AGENT_STATE[k]}", { statePath: stateFile });
        expect(b.stdout.trim()).toBe("state=hello");
    });
    it("RF-SH-006c: spawnShellSync restores shopt options + cwd recorded in the snapshot (P-08)", () => {
        const dir = mkdtempSync(join(tmpdir(), "shrepl-oneshot-shopt-"));
        const stateFile = join(dir, ".agent_state.sh");
        const a = spawnShellSync("shopt -s globstar; cd /tmp; echo ok", { statePath: stateFile });
        expect(a.exitCode).toBe(0);
        const b = spawnShellSync("shopt -p globstar; pwd", { statePath: stateFile });
        expect(b.stdout).toContain("shopt -s globstar");
        expect(b.stdout).toContain("/tmp");
    });
});
