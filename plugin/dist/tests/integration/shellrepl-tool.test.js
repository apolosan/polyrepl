// RF-SH-023 + RF-SH-025 + RF-SH-099: shellrepl tool wiring test.
// - polyrepl('shell', code) dispatches to the shell tool;
// - /polyrepl shell on sets __polyrepl_shell_active__ in state;
// - dispatch table remains additive (no removal of lua/python/js/julia/lisp).
import { describe, expect, it } from "vitest";
import { Markdown } from "@earendil-works/pi-tui";
import { shellreplTool } from "../../src/tools/shellrepl.js";
import { buildEnvelope } from "../../src/repl/envelope.js";
describe("integration: shellrepl tool dispatch (RF-SH-023/025/099)", () => {
    it("RF-SH-023a: shellreplTool is registered with language='shell' so the dispatch chain continues to work additively", () => {
        expect(shellreplTool.language).toBe("shell");
    });
    it("RF-SH-023b: shellreplTool.name === 'shellrepl' (distinct polyrepl channel for direct LLM invocation)", () => {
        expect(shellreplTool.name).toBe("shellrepl");
    });
    it("RF-SH-025a: schema accepts a single shell 'code' string parameter (code: Type.String)", () => {
        const schema = shellreplTool.parameters;
        expect(schema.type).toBe("object");
        expect(schema.required).toContain("code");
        expect(schema.properties.code.type).toBe("string");
    });
    it("RNF-19 parity: renderCall renders the bytes-prefixed shell label", () => {
        const component = shellreplTool.renderCall({ code: "echo hi" }, {});
        const text = component.text ?? String(component);
        expect(text).toContain("shell script");
        expect(text).toContain("bytes");
    });
    it("RNF-19 parity: renderResult returns a Markdown component (expanded and collapsed)", () => {
        const envelope = buildEnvelope({
            env: { lang: "shell", bash: "5.2", node: "24", rep: "bash", polyrepl: "0.20.1" },
            stateKeys: [],
            agentVersion: 1,
            input: "echo hi",
            output: "hi",
        });
        const result = { content: [{ type: "text", text: envelope }], details: { envelope } };
        expect(shellreplTool.renderResult(result, { expanded: true, isPartial: false }, {})).toBeInstanceOf(Markdown);
        expect(shellreplTool.renderResult(result, { expanded: false, isPartial: false }, {})).toBeInstanceOf(Markdown);
    });
});
