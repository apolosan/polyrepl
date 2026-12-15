import { describe, it, expect } from "vitest";
import { buildEnvelope, buildEnvelopeSections } from "../../src/repl/envelope.js";
import { polyreplTool } from "../../src/tools/polyrepl.js";
import { Text } from "@earendil-works/pi-tui";
const baseEnv = { lua: "Lua 5.5", rep: "lua5.5 -i", polyrepl: "0.6.0" };
describe("RF-POLY-01: polyrepl renderCall shows only 'polyrepl'", () => {
    it("renderCall returns Text with exactly 'polyrepl' (no bytes, no language)", async () => {
        const c = polyreplTool.renderCall({ code: "print('hi')", language: "python" }, {});
        const s = c.text ?? c.toString?.() ?? String(c);
        expect(s.trim()).toBe("polyrepl");
        expect(s).not.toContain("bytes");
        expect(s).not.toContain("script");
    });
    it("renderCall with lua also shows only polyrepl", async () => {
        const c = polyreplTool.renderCall({ code: "print('hi')", language: "lua" }, {});
        const s = c.text ?? c.toString?.() ?? String(c);
        expect(s.trim()).toBe("polyrepl");
    });
});
describe("RF-POLY-02: DUMP section removed from envelope", () => {
    it("buildEnvelope without dump has no DUMP section", () => {
        const env = buildEnvelope({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            // dump omitted
        });
        expect(env).not.toContain("## [DUMP]");
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
        });
        expect(sections.map(s => s.label)).not.toContain("DUMP");
        expect(sections.map(s => s.label)).toEqual(["ENV", "STATE", "INPUT", "OUTPUT", "END"]);
    });
    it("buildEnvelope with helpers and context but no dump still in correct order", () => {
        const sections = buildEnvelopeSections({
            env: baseEnv,
            stateKeys: ["a"],
            agentVersion: 1,
            input: "print('x')",
            output: "x\n",
            helpers: "help",
            context: "ctx",
            reflection: "ref"
        });
        expect(sections.map(s => s.label)).toEqual(["ENV", "HELPERS", "STATE", "INPUT", "OUTPUT", "REFLECTION", "CONTEXT", "END"]);
    });
});
