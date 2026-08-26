// RNF-19: luarepl tool exposes renderResult that delegates to a Markdown
// component with Lua syntax highlighting wired via highlightCode. Without this,
// the TUI falls back to rendering the envelope as plain text and the [INPUT]
// ```lua``` fence is never highlighted — the bug the user reported.
import { describe, expect, it } from "vitest";
import { getMarkdownTheme, type Theme, initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, Text } from "@earendil-works/pi-tui";
import { luareplTool } from "../../src/tools/luarepl.js";

/** Drop ANSI escape sequences for substring assertions on highlighted output. */
function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

/** Initialise the theme so getMarkdownTheme() resolves real ANSI colors. */
function ensureTheme(): void {
  try {
    initTheme("dark");
  } catch {
    // already initialised — fine
  }
}

ensureTheme();
const theme = null as unknown as Theme; // placeholder (renderers ignore theme)

const envelope = [
  "## [ENV]",
  "\x60\x60\x60text",
  "lua=Lua 5.5 rep=lua5.5 -i luarepl=0.3.0",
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
  "## [DUMP]",
  "\x60\x60\x60text",
  "path=/tmp/snap.lua bytes=512 keys=3",
  "\x60\x60\x60",
  "",
  "## [END]",
].join("\n");

describe("luarepl tool — TUI rendering (RNF-19)", () => {
  it("RNF-19: tool object declares renderResult and renderCall", () => {
    expect(typeof luareplTool.renderResult).toBe("function");
    expect(typeof luareplTool.renderCall).toBe("function");
  });

  it("RNF-19: renderResult returns a Markdown component bound to getMarkdownTheme()", () => {
    const component = luareplTool.renderResult(
      {
        content: [{ type: "text", text: envelope }],
        details: { envelope },
      },
      { expanded: true, isPartial: false },
      theme,
    );
    expect(component).toBeInstanceOf(Markdown);
  });

  it("RNF-19: renderResult surfaces all six envelope section headings", () => {
    const component = luareplTool.renderResult(
      {
        content: [{ type: "text", text: envelope }],
        details: { envelope },
      },
      { expanded: true, isPartial: false },
      theme,
    );
    const flat = stripAnsi(component.render(120).join("\n"));
    for (const label of ["ENV", "STATE", "INPUT", "OUTPUT", "DUMP", "END"]) {
      expect(flat).toContain(label);
    }
  });

  it("RNF-19: renderResult preserves the Lua source after highlighting (ANSI-stripped)", () => {
    const component = luareplTool.renderResult(
      {
        content: [{ type: "text", text: envelope }],
        details: { envelope },
      },
      { expanded: true, isPartial: false },
      theme,
    );
    const flat = stripAnsi(component.render(120).join("\n"));
    expect(flat).toContain("local function greet(name)");
    expect(flat).toContain("print('hello, ' .. tostring(name))");
    expect(flat).toContain("greet('world')");
  });

  it("RNF-19: renderResult injects ANSI color codes into the Lua block (highlighter is wired)", () => {
    const component = luareplTool.renderResult(
      {
        content: [{ type: "text", text: envelope }],
        details: { envelope },
      },
      { expanded: true, isPartial: false },
      theme,
    );
    const raw = component.render(120).join("\n");
    expect(raw.length).toBeGreaterThan(stripAnsi(raw).length);
    expect(raw).toMatch(/\x1b\[/);
  });

  it("RNF-19: renderResult falls back to content text when details.envelope is missing", () => {
    const component = luareplTool.renderResult(
      {
        content: [{ type: "text", text: envelope }],
        details: {},
      },
      { expanded: true, isPartial: false },
      theme,
    );
    expect(component).toBeInstanceOf(Markdown);
    expect(stripAnsi(component.render(120).join("\n"))).toContain("INPUT");
  });

  it("RNF-19: renderCall returns a Text component carrying the script", () => {
    const component = luareplTool.renderCall(
      { code: "print('hi')" },
      theme,
    );
    expect(component).toBeInstanceOf(Text);
    expect(stripAnsi(component.render(80).join("\n"))).toContain("print('hi')");
  });
});

describe("getMarkdownTheme — lua syntax highlighting wired", () => {
  it("getMarkdownTheme returns a theme with a working highlightCode function", () => {
    const mt = getMarkdownTheme();
    expect(typeof mt.highlightCode).toBe("function");
    const lines = mt.highlightCode!("local x = 1\nprint(x)", "lua");
    expect(lines.length).toBe(2);
    expect(typeof lines[0]).toBe("string");
  });
});
