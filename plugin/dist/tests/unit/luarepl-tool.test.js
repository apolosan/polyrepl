// RNF-19: luarepl tool exposes renderResult that delegates to a Markdown
// component with Lua syntax highlighting wired via highlightCode. Without this,
// the TUI falls back to rendering the envelope as plain text and the [INPUT]
// ```lua``` fence is never highlighted — the bug the user reported.
import { describe, expect, it } from "vitest";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, Text } from "@earendil-works/pi-tui";
import { luareplTool } from "../../src/tools/luarepl.js";
/** Drop ANSI escape sequences for substring assertions on highlighted output. */
function stripAnsi(s) {
    return s.replace(/\x1b\[[0-9;]*m/g, "");
}
/** Initialise the theme so getMarkdownTheme() resolves real ANSI colors. */
function ensureTheme() {
    try {
        initTheme("dark");
    }
    catch {
        // already initialised — fine
    }
}
ensureTheme();
const theme = null; // placeholder (renderers ignore theme)
const envelope = [
    "## [ENV]",
    "\x60\x60\x60text",
    "lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.6.0",
    "\x60\x60\x60",
    "",
    "## [STATE]",
    "\x60\x60\x60text",
    "AGENT_STATE keys: x (1 entries, AGENT_VERSION=1)",
    "\x60\x60\x60",
    "",
    "## [INPUT]",
    "\x60\x60\x60lua",
    "local function greet(name)",
    "  print('hello, ' .. tostring(name))",
    "end",
    "greet('world')",
    "\x60\x60\x60",
    "",
    "## [OUTPUT]",
    "\x60\x60\x60text",
    "hello, world",
    "\x60\x60\x60",
    "",
    // RF-UX-NODUMP: the [DUMP] block was retired — the fixture mirrors the
    // envelope buildEnvelope actually produces today.
    "## [END]",
].join("\n");
describe("luarepl tool — TUI rendering (RNF-19)", () => {
    it("RNF-19: tool object declares renderResult and renderCall", () => {
        expect(typeof luareplTool.renderResult).toBe("function");
        expect(typeof luareplTool.renderCall).toBe("function");
    });
    it("RNF-19: renderResult returns a Markdown component bound to getMarkdownTheme()", () => {
        const component = luareplTool.renderResult({
            content: [{ type: "text", text: envelope }],
            details: { envelope },
        }, { expanded: true, isPartial: false }, theme);
        expect(component).toBeInstanceOf(Markdown);
    });
    it("RNF-19: renderResult surfaces all five envelope section headings", () => {
        const component = luareplTool.renderResult({
            content: [{ type: "text", text: envelope }],
            details: { envelope },
        }, { expanded: true, isPartial: false }, theme);
        const flat = stripAnsi(component.render(120).join("\n"));
        // RF-UX-NODUMP: [DUMP] is retired — the rest of the canonical labels must stay.
        for (const label of ["ENV", "STATE", "INPUT", "OUTPUT", "END"]) {
            expect(flat).toContain(label);
        }
        expect(flat).not.toContain("[DUMP]");
    });
    it("RNF-19: renderResult preserves the Lua source after highlighting (ANSI-stripped)", () => {
        const component = luareplTool.renderResult({
            content: [{ type: "text", text: envelope }],
            details: { envelope },
        }, { expanded: true, isPartial: false }, theme);
        const flat = stripAnsi(component.render(120).join("\n"));
        expect(flat).toContain("local function greet(name)");
        expect(flat).toContain("print('hello, ' .. tostring(name))");
        expect(flat).toContain("greet('world')");
    });
    it("RNF-19: renderResult injects ANSI color codes into the Lua block (highlighter is wired)", () => {
        const component = luareplTool.renderResult({
            content: [{ type: "text", text: envelope }],
            details: { envelope },
        }, { expanded: true, isPartial: false }, theme);
        const raw = component.render(120).join("\n");
        expect(raw.length).toBeGreaterThan(stripAnsi(raw).length);
        expect(raw).toMatch(/\x1b\[/);
    });
    it("RNF-19: renderResult falls back to content text when details.envelope is missing", () => {
        const component = luareplTool.renderResult({
            content: [{ type: "text", text: envelope }],
            details: {},
        }, { expanded: true, isPartial: false }, theme);
        expect(component).toBeInstanceOf(Markdown);
        expect(stripAnsi(component.render(120).join("\n"))).toContain("INPUT");
    });
    it("RF-31: renderCall returns a brief summary — raw script body is NOT duplicated (renderResult already surfaces it via [INPUT])", () => {
        const longScript = "print('hi')\nfor i=1,100 do\n  print(i)\nend";
        const component = luareplTool.renderCall({ code: longScript }, theme);
        expect(component).toBeInstanceOf(Text);
        const rendered = stripAnsi(component.render(80).join("\n"));
        // Raw script body MUST NOT appear — renderCall is a brief summary only;
        // the script is rendered (with [INPUT] tag + Lua highlight) inside renderResult.
        expect(rendered).not.toContain("print('hi')");
        expect(rendered).not.toContain("for i=1,100");
        // Brief summary — at most a single short line (no full script body).
        expect(rendered.trim().length).toBeGreaterThan(0);
        expect(rendered.trim().length).toBeLessThan(80);
    });
});
describe("getMarkdownTheme — lua syntax highlighting wired", () => {
    it("getMarkdownTheme returns a theme with a working highlightCode function", () => {
        const mt = getMarkdownTheme();
        expect(typeof mt.highlightCode).toBe("function");
        const lines = mt.highlightCode("local x = 1\nprint(x)", "lua");
        expect(lines.length).toBe(2);
        expect(typeof lines[0]).toBe("string");
    });
});
describe("RF-45: renderResult honors ToolRenderResultOptions.expanded", () => {
    const RESULT = { content: [{ type: "text", text: envelope }], details: { envelope } };
    it("RF-59: expanded=false renders a whole-frame few-line summary (hint + counts, content hidden)", () => {
        const comp = luareplTool.renderResult(RESULT, { expanded: false, isPartial: false }, theme);
        const flat = stripAnsi(comp.render(120).join("\n"));
        const nonEmpty = flat.split("\n").filter((l) => l.trim().length > 0);
        expect(nonEmpty.length).toBeLessThanOrEqual(6);
        expect(flat).toContain("ctrl+o to expand");
        expect(flat).toContain("OUTPUT: 1");
        expect(flat).not.toContain("greet('world')");
        expect(flat).not.toContain("hello, world");
    });
    it("RF-45: expanded=true renders the full envelope (no collapse hint)", () => {
        const comp = luareplTool.renderResult(RESULT, { expanded: true, isPartial: false }, theme);
        const flat = stripAnsi(comp.render(120).join("\n"));
        expect(flat).toContain("greet('world')");
        expect(flat).not.toContain("ctrl+o to expand");
    });
    it("RF-48: missing options collapse large envelopes (size-based default)", () => {
        const bigEnvelope = envelope.replace("hello, world", "hello, world\n" + Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"));
        const comp = luareplTool.renderResult({ content: [{ type: "text", text: bigEnvelope }], details: { envelope: bigEnvelope } }, undefined, theme);
        const flat = stripAnsi(comp.render(120).join("\n"));
        expect(flat).toContain("ctrl+o to expand");
        expect(flat).not.toContain("line 39");
    });
    it("RF-48: missing options keep small envelopes expanded (below collapse threshold)", () => {
        const small = [
            "## [ENV]", "\x60\x60\x60text", "lua=x", "\x60\x60\x60",
            "## [STATE]", "\x60\x60\x60text", "k: 1", "\x60\x60\x60",
            "## [INPUT]", "\x60\x60\x60lua", "print(1)", "\x60\x60\x60",
            "## [OUTPUT]", "\x60\x60\x60text", "1", "\x60\x60\x60",
            "## [END]",
        ].join("\n");
        const comp = luareplTool.renderResult({ content: [{ type: "text", text: small }], details: { envelope: small } }, undefined, theme);
        const flat = stripAnsi(comp.render(120).join("\n"));
        expect(flat).toContain("print(1)");
        expect(flat).not.toContain("ctrl+o to expand");
    });
    it("RF-45: collapsed rendering is a display concern only — content text is never altered", () => {
        luareplTool.renderResult(RESULT, { expanded: false, isPartial: false }, theme);
        expect(RESULT.content[0].text).toBe(envelope);
        expect(RESULT.details.envelope).toBe(envelope);
    });
});
describe("RF-46: helper anticipation — guidance facing the model", () => {
    it("RF-46: promptGuidelines instruct helper-first usage (prefer packs over raw stdlib)", () => {
        const joined = (luareplTool.promptGuidelines ?? []).join("\n");
        expect(joined).toContain("PREFER helpers");
        expect(joined).toContain("fs.read_file");
        expect(joined).toContain("helpers.help");
    });
    it("RF-46: description points the model at helper discovery commands", () => {
        expect(luareplTool.description).toContain("helpers.list()");
        expect(luareplTool.description).toContain("helpers.help");
    });
    it("RNF-21: anticipation guidance stays compact (description + guidelines < 2200 chars)", () => {
        const total = (luareplTool.description ?? "").length
            + (luareplTool.promptGuidelines ?? []).join("\n").length;
        expect(total).toBeLessThan(2200);
    });
});
describe("RF-49: tool description — helper delegation, truncation rule, MCP direct access", () => {
    it("RF-49: description proposes helper packs for file I/O and shell (no io.open/os.execute lock)", () => {
        expect(luareplTool.description).toContain("fs.read_file");
        expect(luareplTool.description).toContain("sh.run");
        expect(luareplTool.description).not.toContain("File I/O via io.open/os.execute");
    });
    it("RF-49: description keeps the output-limits rule (50KB / 2000 lines)", () => {
        expect(luareplTool.description).toContain("truncated at 50KB / 2000 lines");
    });
    it("RF-49: description states MCP tools are invoked directly from pi — luarepl not required", () => {
        expect(luareplTool.description).toContain("MCP");
        expect(luareplTool.description).toMatch(/directly from pi/i);
    });
    it("RF-49: guidelines keep the helper-first preference and do not hard-lock io.open", () => {
        const joined = (luareplTool.promptGuidelines ?? []).join("\n");
        expect(joined).toContain("PREFER helpers");
        expect(joined).toContain("only when no helper matches");
    });
});
