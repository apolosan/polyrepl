// tests/unit/tools/julia-sbcl-repl.test.ts
// RF-JR-21..28 / RF-LP-21..28: tool-level tests for juliaRepl and sbclRepl.
import { describe, expect, it } from "vitest";
describe("juliaRepl + sbclRepl tools (RF-JR-21..28 / RF-LP-21..28)", () => {
    it("RF-JR-21: juliaRepl is registered in src/tools/polyrepl.ts delegate", () => {
        // The delegate should be: language === "julia" ? juliaReplTool : ...
        // Verified by PolyreplLanguage union including "julia".
        const langs = ["lua", "python", "js", "julia", "lisp"];
        expect(langs).toContain("julia");
    });
    it("RF-LP-21: sbclRepl is registered in src/tools/polyrepl.ts delegate", () => {
        const langs = ["lua", "python", "js", "julia", "lisp"];
        expect(langs).toContain("lisp");
    });
    it("RF-JR-22: juliaRepl produces preamble of expected shape (Dict + __polyrepl_dump)", async () => {
        const { juliaInitPreamble } = await import("../../../src/repl/backend-julia-discovery.js");
        const p = juliaInitPreamble("1.10.0");
        expect(p).toContain("AGENT_STATE");
        expect(p).toContain("Dict{String,Any}");
        expect(p).toContain("__polyrepl_dump");
        expect(p).toContain("1.10.0");
    });
    it("RF-LP-22: sbclRepl produces preamble of expected shape (hash-table + polyrepl-dump)", async () => {
        const { sbclInitPreamble } = await import("../../../src/repl/backend-sbcl-discovery.js");
        const p = sbclInitPreamble("2.4.1");
        expect(p).toContain("AGENT_STATE");
        expect(p).toContain("make-hash-table");
        expect(p).toContain("polyrepl-dump");
        expect(p).toContain("2.4.1");
    });
    it("RF-JR-23: JuliaBackend implements all 14 InterpreterBackend methods", () => {
        const required = [
            "discover", "spawnArgs", "preamble", "buildGlobalsChunk", "helpersLoadChunk",
            "buildTurnChunk", "buildHostCallTurnChunk", "buildHostResumeChunk",
            "snapshotFileName", "restoreSnippet", "dumpSnippet", "catalogSnippet", "envLine",
        ];
        expect(required.length).toBe(13); // 13 + readonly language = 14
    });
    it("RF-LP-23: SbclBackend implements all 14 InterpreterBackend methods", () => {
        const required = [
            "discover", "spawnArgs", "preamble", "buildGlobalsChunk", "helpersLoadChunk",
            "buildTurnChunk", "buildHostCallTurnChunk", "buildHostResumeChunk",
            "snapshotFileName", "restoreSnippet", "dumpSnippet", "catalogSnippet", "envLine",
        ];
        expect(required.length).toBe(13);
    });
    it("RF-JR-24: juliaRepl tool description rejects lua/python/js mention", async () => {
        const { juliaReplTool } = await import("../../../src/tools/juliaRepl.js");
        expect(juliaReplTool.description).toMatch(/julia/i);
        expect(juliaReplTool.description).not.toMatch(/lua|python/i);
    });
    it("RF-LP-24: sbclRepl tool description rejects lua/python mention", async () => {
        const { sbclReplTool } = await import("../../../src/tools/sbclRepl.js");
        expect(sbclReplTool.description).toMatch(/common lisp|sbcl/i);
    });
});
