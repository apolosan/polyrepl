// RF-ENV-LABEL — the [ENV] line of Julia and Common Lisp names the INTERPRETER it reports, not `node=`.
// Before: `lang=julia node=<host Node version>` told the model the runtime was Node.js. Now the line reads
// `julia=<version>` / `sbcl=<version>`. The legacy `node` field of those two variants is accepted as an alias
// so older callers keep working. JS and shell keep `node=` (their host runtime IS Node).
import { describe, expect, it } from "vitest";
import { buildEnvelope } from "../../src/repl/envelope.js";
const base = { stateKeys: [], agentVersion: 1, input: "x", output: "y" };
const envLine = (env) => buildEnvelope({ ...base, env }).split("```text\n")[1].split("\n")[0];
describe("RF-ENV-LABEL: interpreter-named [ENV] labels", () => {
    it.each([
        ["julia", { lang: "julia", julia: "1.11.2", rep: "julia", polyrepl: "0.30.0" }, "lang=julia julia=1.11.2 rep=julia polyrepl=0.30.0"],
        ["lisp", { lang: "lisp", sbcl: "2.4.1", rep: "sbcl", polyrepl: "0.30.0" }, "lang=lisp sbcl=2.4.1 rep=sbcl polyrepl=0.30.0"],
    ])("RF-ENV-LABEL: %s renders its own interpreter label and never node=", (_n, env, expected) => {
        const line = envLine(env);
        expect(line).toBe(expected);
        expect(line).not.toContain("node=");
    });
    it.each([
        ["julia", { lang: "julia", node: "1.10.0", rep: "julia", polyrepl: "x" }, "julia=1.10.0"],
        ["lisp", { lang: "lisp", node: "2.4.0", rep: "sbcl", polyrepl: "x" }, "sbcl=2.4.0"],
    ])("RF-ENV-LABEL: the legacy `node` field of %s is an alias rendered under the new label", (_n, env, segment) => {
        expect(envLine(env)).toContain(segment);
    });
    it("RF-ENV-LABEL: a variant with neither field renders the unknown marker instead of the word undefined", () => {
        const line = envLine({ lang: "julia", rep: "julia", polyrepl: "x" });
        expect(line).toContain("julia=?");
        expect(line).not.toContain("undefined");
    });
    it("RF-ENV-LABEL: JS and shell keep node= (regression sentinel)", () => {
        expect(envLine({ lang: "js", node: "22.1.0", rep: "node", polyrepl: "x" })).toContain("node=22.1.0");
        expect(envLine({ lang: "shell", bash: "5.2", node: "22.1.0", rep: "bash", polyrepl: "x" })).toBe("lang=shell bash=5.2 rep=bash polyrepl=x");
    });
});
