// RF-795/RF-330: the envelope JS variant — [ENV] body, ```javascript INPUT
// fence, and the [JSREPL] collapsed preview header. Locks the Phase 3
// envelope.ts contract that the jsrepl tool (Phase 4) renders.
import { describe, expect, it } from "vitest";
import { buildEnvelope, buildCollapsedPreview } from "../../src/repl/envelope.js";
const BASE = {
    env: { lang: "js", node: "24.16.0", rep: "node bridge.mjs", polyrepl: "0.16.1" },
    stateKeys: ["counter"],
    agentVersion: 1,
    input: "6 * 7",
    output: "42",
};
describe("RF-795: envelope JS env variant", () => {
    it("renders [ENV] with lang=js node= rep= polyrepl= (no py/ipykernel fields)", () => {
        const env = buildEnvelope(BASE);
        expect(env).toContain("lang=js node=24.16.0 rep=node bridge.mjs polyrepl=0.16.1");
        expect(env).not.toContain("ipykernel=");
    });
    it("fences [INPUT] as ```javascript (JS syntax hint, RF-330-b)", () => {
        const env = buildEnvelope(BASE);
        expect(env).toContain("```javascript");
        expect(env).toContain("6 * 7");
    });
    it("renders [OUTPUT] body and [STATE] keys line (RF-320 caps stay language-neutral)", () => {
        const env = buildEnvelope(BASE);
        expect(env).toContain("42");
        expect(env).toContain("AGENT_STATE keys: counter (1 entries, AGENT_VERSION=1)");
        expect(env).toContain("[END]");
    });
});
describe("RF-795: buildCollapsedPreview JS header", () => {
    it("renders the ## [JSREPL] collapsed header (not PYREPL/LUAREPL)", () => {
        const env = buildEnvelope(BASE);
        const preview = buildCollapsedPreview(env, "js");
        expect(preview).toContain("## [JSREPL]");
        expect(preview).not.toContain("## [PYREPL]");
        expect(preview).not.toContain("## [LUAREPL]");
    });
});
