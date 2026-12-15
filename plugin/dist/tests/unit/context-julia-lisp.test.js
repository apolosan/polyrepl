// tests/unit/context-julia-lisp.test.ts
//
// RF-JR-93 / RF-LP-93: the [CONTEXT] pipeline must support the Julia and SBCL
// backends exactly like Lua/Python/JS — language-aware prompts, a read snippet
// that returns the previous general context, and an injection-safe write
// snippet that stores the new context in AGENT_STATE.
import { describe, expect, it } from "vitest";
import { buildGeneralPrompt, buildJuliaContextReadSnippet, buildJuliaContextWriteSnippet, buildSbclContextReadSnippet, buildSbclContextWriteSnippet, buildSpecificPrompt, generateContext, parseJsContextReadOutput, } from "../../src/repl/context.js";
const action = { ok: true, input: "x = 1", output: "1", durationMs: 5 };
function stateFixture() {
    return {
        general: "user is refactoring the CSV parser",
        specific: "the agent inspected parser.py",
        turn: 2,
        updated_at: "2026-10-15T00:00:00.000Z",
    };
}
describe("RF-JR-93 / RF-LP-93: [CONTEXT] support for Julia and SBCL", () => {
    it("buildSpecificPrompt names Julia and fences the input as julia", () => {
        const prompt = buildSpecificPrompt(action, "julia", "en-us");
        expect(prompt).toContain("Julia REPL");
        expect(prompt).toContain("```julia");
    });
    it("buildGeneralPrompt names Common Lisp for the lisp backend", () => {
        const prompt = buildGeneralPrompt("new specific", "previous general", "lisp", "en-us");
        expect(prompt).toContain("Common Lisp REPL");
    });
    it("Julia write snippet carries the state as base64 JSON; the read frame parses back", () => {
        const state = stateFixture();
        const write = buildJuliaContextWriteSnippet(state);
        const match = /base64decode\("([A-Za-z0-9+/=]+)"\)/.exec(write);
        expect(match, "the write snippet must embed a base64 payload").not.toBeNull();
        const decoded = JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
        expect(decoded).toEqual(state);
        // Arbitrary text (quotes/backslashes/newlines) survives the round trip.
        const tricky = { ...state, general: 'quotes " and \\ and\nnewline and $var' };
        const trickyMatch = /base64decode\("([A-Za-z0-9+/=]+)"\)/.exec(buildJuliaContextWriteSnippet(tricky));
        expect(JSON.parse(Buffer.from(trickyMatch[1], "base64").toString("utf8"))).toEqual(tricky);
        // The read snippet returns AGENT_STATE["context"], whose JSON shape the host parses.
        expect(buildJuliaContextReadSnippet()).toContain("AGENT_STATE");
        expect(parseJsContextReadOutput(JSON.stringify(state))).toEqual({
            general: state.general,
            turn: state.turn,
        });
    });
    it("SBCL write snippet carries the state as base64 JSON; the read snippet reads AGENT_STATE context", () => {
        const state = stateFixture();
        const write = buildSbclContextWriteSnippet(state);
        const match = /base64-decode-string "([A-Za-z0-9+/=]+)"/.exec(write);
        expect(match, "the write snippet must embed a base64 payload").not.toBeNull();
        expect(JSON.parse(Buffer.from(match[1], "base64").toString("utf8"))).toEqual(state);
        expect(buildSbclContextReadSnippet()).toContain("state-get");
    });
    it("generateContext forwards the lisp language hint to the sub-LLM prompt", async () => {
        let captured = "";
        const result = await generateContext(action, null, async (prompt) => {
            captured = prompt;
            return "the user is refactoring the CSV parser";
        }, undefined, "lisp", "en-us");
        expect(captured).toContain("Common Lisp REPL");
        expect(result.state?.general).toBe("the user is refactoring the CSV parser");
    });
});
