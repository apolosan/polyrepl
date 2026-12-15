// RF-SH-001..005, RF-SH-010, RF-SH-028 — ShellBackend contract and idempotency.
// SHREPL_PLAN.md + SHREPL_PLAN_AUDIT.md. Test-battery brainstormed per
// AGENTS.md Restrictions 2/4. RNF traceability: RNF-SH-002 (coverage >=90%).
import { describe, expect, it } from "vitest";
import { ShellBackend } from "../../src/repl/backend-shell.js";
describe("ShellBackend (RF-SH-001..005)", () => {
    it("RF-SH-001: language is exactly 'shell' so dispatcher branches additively", () => {
        expect(new ShellBackend().language).toBe("shell");
    });
    it("RF-SH-005: spawnArgs returns ['-i'] regardless of discovery (canonical Lua-style)", () => {
        const be = new ShellBackend();
        expect(be.spawnArgs()).toEqual(["-i"]);
        expect(be.spawnArgs({ bin: "/bin/bash", version: "5.1", args: [] })).toEqual([
            "-i",
        ]);
    });
    it("RF-SH-001b: snapshot file name matches *.sh extension so restoreSnippet and dumpSnippet agree", () => {
        expect(new ShellBackend().snapshotFileName()).toBe("agent_state.sh");
    });
    it("RF-SH-001c: env line uses the 'shell=' prefix schema shared with other backends", () => {
        const line = new ShellBackend().envLine({
            version: "5.1",
            bin: "/bin/bash",
            polyrepl: "0.20.1",
        });
        expect(line).toMatch(/^shell=/);
        expect(line).toContain("bash=5.1");
        expect(line).toContain("bin=/bin/bash");
    });
    it("RF-SH-002b: preamble declares the AGENT_STATE bash hash with safe defaults (no env leak path)", () => {
        const src = new ShellBackend().preamble({
            projectRoot: "/tmp/proj",
            helpersDir: "/tmp/proj/.agent/shell/helpers",
        });
        expect(src).toContain("AGENT_STATE=");
        expect(src).toContain("POLYREPL_DUMP");
        expect(src).toContain("POLYREPL_RESTORE");
        expect(src).toContain("declare -p AGENT_STATE");
    });
    it("RF-SH-007a: dumpSnippet persists AGENT_STATE via declare -p to the snapshot file", () => {
        const src = new ShellBackend().dumpSnippet("/p/.agent/snapshots/agent_state.sh", "abc123");
        expect(src).toContain("declare -p AGENT_STATE");
        expect(src).toContain("/p/.agent/snapshots/agent_state.sh");
        expect(src).toContain("abc123");
    });
    it("RF-SH-007b: restoreSnippet sources the rcfile, hydrates AGENT_STATE, traps parse errors", () => {
        const src = new ShellBackend().restoreSnippet("/p/.agent/snapshots/agent_state.sh", "deadbeef");
        // The path is quoted so a project root containing spaces still restores.
        // (Session-recovery amendment 2026-10-15; contract in RF-SH-007b unchanged.)
        expect(src).toContain('source "/p/.agent/snapshots/agent_state.sh"');
        // Hydration is done by `source`; the snippet then re-declares the array so
        // a missing snapshot cannot leave AGENT_STATE unbound. (Amendment
        // 2026-10-15; the old assertion required the literal `AGENT_STATE=` which
        // only appears in the snapshot file, not in the restore snippet.)
        expect(src).toContain("declare -A AGENT_STATE");
        expect(src).toContain("deadbeef");
    });
    it("RF-SH-001d: catalog snippet echoes the one-shot catalog seed by emitting no body (gate arms elsewhere)", () => {
        expect(new ShellBackend().catalogSnippet()).toBe("");
    });
    it("RF-SH-002a: discover() resolves bash from PATH and always returns args ['-i']", async () => {
        const d = await new ShellBackend().discover();
        expect(d.bin.length).toBeGreaterThan(0);
        expect(d.args).toEqual(["-i"]);
        expect(d.version.length).toBeGreaterThan(0);
        expect(d.version).toMatch(/\d+\.\d+/);
    });
    it("RF-SH-003: discover() honors overrideBin (POLYREPL_SHELL_BIN / SHREPL_BASH seam)", async () => {
        const d = await new ShellBackend().discover({ overrideBin: "bash" });
        expect(d.bin).toBe("bash");
        expect(d.args).toEqual(["-i"]);
    });
    it("RF-SH-004: discover() records the bin, version banner and args together", async () => {
        const d = await new ShellBackend().discover({ overrideBin: "bash" });
        // `bash --version` first line: "GNU bash, version 5.2.21(1)-release ..."
        expect(d.version).toMatch(/(\d+)\.(\d+)/);
        expect(d.bin).toBe("bash");
        expect(d.args).toEqual(["-i"]);
    });
    it("RF-SH-005b: buildTurnChunk wraps code with monotonic nonce sentinel wrappers (P-01 audit patch)", () => {
        const chunk = new ShellBackend().buildTurnChunk("echo hi", "42_999");
        expect(chunk).toContain("POLYREPL_MARK_42_999_START");
        expect(chunk).toContain("POLYREPL_MARK_42_999_END");
        expect(chunk).toContain("echo hi");
        expect(chunk).toContain("declare -p AGENT_STATE");
    });
    it("RF-SH-002b: discover() prefers POLYREPL_SHELL_BIN when no explicit override is passed", async () => {
        const prev = process.env.POLYREPL_SHELL_BIN;
        process.env.POLYREPL_SHELL_BIN = "bash";
        try {
            const d = await new ShellBackend().discover();
            expect(d.bin).toBe("bash");
        }
        finally {
            if (prev === undefined)
                delete process.env.POLYREPL_SHELL_BIN;
            else
                process.env.POLYREPL_SHELL_BIN = prev;
        }
    });
    it("RF-SH-028: monotonic nonce survives 1000 increments without collision", () => {
        const be = new ShellBackend();
        const seen = new Set();
        for (let i = 0; i < 1000; i++) {
            const id = be.nextNonce(i + 1, 1234);
            expect(seen.has(id)).toBe(false);
            seen.add(id);
        }
        expect(seen.size).toBe(1000);
    });
});
