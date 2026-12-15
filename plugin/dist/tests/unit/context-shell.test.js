// tests/unit/context-shell.test.ts
// RF-SH-026/027 parity: the shell backend participates in the [CONTEXT] /
// [SITUATION] / [REFLECTION] learner surfaces with the same contracts as
// Julia/SBCL. These tests pin the shell-specific snippets and labels.
import { describe, expect, it } from "vitest";
import { buildShellContextReadSnippet, buildShellContextWriteSnippet, buildSpecificPrompt, parseJsContextReadOutput, } from "../../src/repl/context.js";
import { normalizeSituation } from "../../src/repl/situation.js";
import { reflectionScriptLabel } from "../../src/repl/reflection.js";
describe("shell [CONTEXT] transport (RF-SH-026/027)", () => {
    it("read snippet targets AGENT_STATE[context] and prints it only when non-empty", () => {
        const snippet = buildShellContextReadSnippet();
        expect(snippet).toContain("AGENT_STATE[context]");
        expect(snippet).toContain("printf");
        expect(snippet).toContain("if [ -n");
    });
    it("write snippet base64-decodes the JSON frame into AGENT_STATE[context]", () => {
        const snippet = buildShellContextWriteSnippet({
            general: "user asked for a fix",
            specific: "ran the test suite",
            turn: 3,
            updated_at: "2026-10-15T00:00:00.000Z",
        });
        expect(snippet).toContain("AGENT_STATE[context]=");
        expect(snippet).toContain("base64 -d");
        // The payload must round-trip to the exact JSON document.
        const b64 = snippet.match(/'([A-Za-z0-9+/=]+)'/)?.[1] ?? "";
        const decoded = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
        expect(decoded.general).toBe("user asked for a fix");
        expect(decoded.turn).toBe(3);
    });
    it("the JSON frame the read snippet prints parses with parseJsContextReadOutput", () => {
        const frame = JSON.stringify({ general: "running the suite", turn: 2 });
        expect(parseJsContextReadOutput(frame + "\n")).toEqual({ general: "running the suite", turn: 2 });
    });
});
describe("shell prompt labels (RF-SH-026/027)", () => {
    it("buildSpecificPrompt uses the POSIX shell name and the bash fence", () => {
        const prompt = buildSpecificPrompt({ ok: true, input: "echo hi", output: "hi", durationMs: 1 }, "shell", "en-us");
        expect(prompt).toContain("POSIX shell REPL");
        expect(prompt).toContain("```bash");
    });
    it("reflectionScriptLabel names the shell script", () => {
        expect(reflectionScriptLabel("shell")).toBe("shell script");
    });
    it("normalizeSituation strips shell runtime spans (RF-SH-026 mirror)", () => {
        const out = normalizeSituation("User wants to run the suite; Bash REPL SHREPL is active now");
        expect(out).not.toMatch(/bash repl/i);
        expect(out).not.toMatch(/shrepl/i);
        expect(out).toContain("run the suite");
    });
});
