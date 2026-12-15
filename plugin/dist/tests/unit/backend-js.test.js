// RF-763: JsBackend implements every InterpreterBackend member.
import { describe, expect, it } from "vitest";
import { JsBackend, JSREPL_SENTINEL_PREFIX } from "../../src/repl/backend-js.js";
describe("backend-js (RF-763)", () => {
    it("RF-763: language literal is exactly 'js'", () => {
        const b = new JsBackend();
        expect(b.language).toBe("js");
    });
    it("RF-763: sentinel prefix is JSREPL (mirrors LUAREPL)", () => {
        expect(JSREPL_SENTINEL_PREFIX).toBe("JSREPL");
    });
    it("RF-763: spawnArgs returns [] (host appends bridge.mjs path)", () => {
        const b = new JsBackend();
        expect(b.spawnArgs()).toEqual([]);
    });
    it("RF-763: preamble includes globalThis.AGENT_STATE root", () => {
        const b = new JsBackend();
        const pre = b.preamble();
        expect(pre).toContain("globalThis.AGENT_STATE");
        expect(pre).toContain("LUAREPL_HEX");
        expect(pre).toContain("LUAREPL_DUMP");
    });
    it("RF-763: snapshotFileName returns 'agent_state.js' (one per backend)", () => {
        const b = new JsBackend();
        expect(b.snapshotFileName()).toBe("agent_state.js");
    });
    it("RF-763: envLine renders lang=js node=<v> rep=bridge polyrepl=<v>", () => {
        const b = new JsBackend();
        const line = b.envLine({ version: "24.16.0", bin: "node", polyrepl: "0.15.1" });
        expect(line).toContain("lang=js");
        expect(line).toContain("node=24.16.0");
        expect(line).toContain("rep=bridge");
        expect(line).toContain("polyrepl=0.15.1");
    });
    it("RF-763: buildGlobalsChunk sets projectRoot and helpersDir on globalThis (no MCP bridge)", () => {
        const b = new JsBackend();
        const out = b.buildGlobalsChunk({
            projectRoot: "/home/test/project",
            execPath: "/usr/bin/node",
            bridgePath: "/usr/lib/bridge.mjs",
            helpersDir: "/usr/lib/helpers",
        });
        expect(out).toContain("LUAREPL_PROJECT_ROOT");
        expect(out).toContain("/home/test/project");
        expect(out).not.toContain("LUAREPL_MCP_BRIDGE"); // native-only since ADR-0024
        expect(out).toContain("LUAREPL_HELPERS_DIR");
    });
    it("RF-763: helpersLoadChunk returns a valid JS expression (IIFE)", () => {
        const b = new JsBackend();
        const src = "globalThis.__h = 1;";
        const wrapped = b.helpersLoadChunk(src);
        // Must be parseable as a JS expression
        expect(() => new Function(wrapped)).not.toThrow();
    });
    it("RF-763: buildTurnChunk emits JSREPL-prefixed one-line turn", () => {
        const b = new JsBackend();
        const chunk = b.buildTurnChunk("42", "abcd1234");
        expect(chunk).toContain("JSREPL");
        expect(chunk).not.toContain("\n"); // single physical line
    });
});
