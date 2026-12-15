// RF-JR-91 / RF-LP-91: the [INPUT] section of JULIAREPL / LISPREPL envelopes
// must fence the source code with the correct language tag (```julia /
// ```lisp) so Markdown renderers apply Julia/Lisp syntax highlighting and
// the turn is not silently mis-classified as plain text.
//
// Prior to this fix, the envelope renderer only knew the lua|python|js|bash
// fences, so Julia/Lisp input fell through to ```text — no highlighting, no
// per-language colour, and the [INPUT] body was effectively invisible.
import { describe, expect, it } from "vitest";
import { buildEnvelope, buildCollapsedPreview } from "../../src/repl/envelope.js";
const JULIA_BASE = {
    env: { lang: "julia", node: "1.10.0", rep: "julia", polyrepl: "0.22.0" },
    stateKeys: ["counter"],
    agentVersion: 1,
    input: "println(\"hello, julia\")\n2 + 2",
    output: "4",
};
const LISP_BASE = {
    env: { lang: "lisp", node: "2.4.0", rep: "sbcl", polyrepl: "0.22.0" },
    stateKeys: ["counter"],
    agentVersion: 1,
    input: "(write-line \"hello, lisp\")\n(+ 1 2)",
    output: "3",
};
describe("RF-JR-91: envelope Julia env variant", () => {
    it("fences [INPUT] as ```julia (Julia syntax hint), not ```text", () => {
        const env = buildEnvelope(JULIA_BASE);
        // The Julia source must be enclosed in a ```julia fence so renderers
        // apply Julia highlighting. The legacy ```text fallback hid the input
        // body under plain monospace and confused the agent.
        expect(env).toContain("```julia");
        expect(env).toContain('println("hello, julia")');
        expect(env).toContain("2 + 2");
    });
    it("[INPUT] body sits between the opening ```julia fence and its closing ``` fence", () => {
        const env = buildEnvelope(JULIA_BASE);
        const openIdx = env.indexOf("```julia");
        const closeIdx = env.indexOf("```", openIdx + 7);
        const bodyIdx = env.indexOf('println("hello, julia")', openIdx);
        expect(openIdx).toBeGreaterThan(-1);
        expect(closeIdx).toBeGreaterThan(openIdx);
        expect(bodyIdx).toBeGreaterThan(openIdx);
        expect(bodyIdx).toBeLessThan(closeIdx);
    });
    it("[OUTPUT] keeps the ```text fence (runtime output is never code)", () => {
        const env = buildEnvelope(JULIA_BASE);
        // [OUTPUT] must remain plain text — output is runtime data, not code.
        const outputIdx = env.indexOf("[OUTPUT]");
        expect(outputIdx).toBeGreaterThan(-1);
        expect(env.substring(outputIdx, outputIdx + 64)).toContain("```text");
    });
    it("buildCollapsedPreview returns the [JULIAREPL] header for Julia turns", () => {
        const env = buildEnvelope(JULIA_BASE);
        const preview = buildCollapsedPreview(env, "julia");
        expect(preview).toContain("## [JULIAREPL]");
        expect(preview).not.toContain("## [LUAREPL]");
    });
});
describe("RF-LP-91: envelope Lisp env variant", () => {
    it("fences [INPUT] as ```lisp (Lisp syntax hint), not ```text", () => {
        const env = buildEnvelope(LISP_BASE);
        expect(env).toContain("```lisp");
        expect(env).toContain('(write-line "hello, lisp")');
        expect(env).toContain("(+ 1 2)");
    });
    it("[INPUT] body sits between the opening ```lisp fence and its closing ``` fence", () => {
        const env = buildEnvelope(LISP_BASE);
        const openIdx = env.indexOf("```lisp");
        const closeIdx = env.indexOf("```", openIdx + 7);
        const bodyIdx = env.indexOf('(write-line "hello, lisp")', openIdx);
        expect(openIdx).toBeGreaterThan(-1);
        expect(closeIdx).toBeGreaterThan(openIdx);
        expect(bodyIdx).toBeGreaterThan(openIdx);
        expect(bodyIdx).toBeLessThan(closeIdx);
    });
    it("buildCollapsedPreview returns the [LISPREPL] header for Lisp turns", () => {
        const env = buildEnvelope(LISP_BASE);
        const preview = buildCollapsedPreview(env, "lisp");
        expect(preview).toContain("## [LISPREPL]");
        expect(preview).not.toContain("## [LUAREPL]");
    });
});
