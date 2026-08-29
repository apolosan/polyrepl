// RF-99: consolidated `polyrepl` tool — one tool that handles BOTH Lua and Python.
// Auto-detects the script language from (1) explicit `language` arg, (2) Python
// syntax markers, (3) the most recently used REPL (persisted via /polyrepl).
// Forwards execute() to the underlying luareplTool / pyreplTool so all envelope
// semantics, RLM wiring, journal events, and AGENT_STATE persistence are shared
// (no duplicated logic). The tool NAME is `polyrepl` — there is no longer a
// separate `luarepl` or `pyrepl` tool name. After `/polyrepl lua on` or
// `/polyrepl python on`, the agent continues to invoke `polyrepl` — only the
// backend it routes to changes. This eliminates the model confusion reported in
// the field: when the agent is in Lua mode, it was sometimes still invoking
// `pyrepl` (or vice-versa) because two tools shared an identical contract.

import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { buildCollapsedPreview } from "../repl/envelope.js";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { luareplTool } from "./luarepl.js";
import { pyreplTool } from "./pyrepl.js";
import { getPolyreplVersion } from "../version.js";

// RF-67 / RF-99: one-shot [HELPERS] catalog gate (single shared flag for the
// consolidated tool — no longer per-backend).
let helpersSectionVisible = true;
export function setHelpersSectionVisible(visible: boolean): void {
  helpersSectionVisible = visible;
}
export function consumeHelpersSection(): boolean {
  const visible = helpersSectionVisible;
  helpersSectionVisible = false;
  return visible;
}

export type PolyreplLanguage = "lua" | "python";

/**
 * Heuristic Python-syntax detection. The agent's free-form code is rarely
 * ambiguous, but we lean toward Python when in doubt (per RF-140 default).
 * Lua-only constructs we check for:  `--` line comments, `local ` keyword,
 * `function ... end`, `do ... end`. Python-only: `def `, `import ` (at statement
 * position), `class `, `print(`, leading whitespace before a `:` (rare in Lua).
 */
export function detectLanguage(code: string, hint: PolyreplLanguage = "python"): PolyreplLanguage {
  const src = code.trimStart();
  // Strong Python signals
  if (/^(?:def |class |from\s+\S+\s+import|import\s+\S)/m.test(src)) return "python";
  if (/\bprint\s*\(/.test(src) && !/--/.test(src)) return "python";
  if (/^\s+[A-Za-z_].*:\s*$/m.test(src) && !/^(local|function|end)\b/m.test(src)) return "python";
  // Strong Lua signals
  if (/^--/m.test(src)) return "lua";
  if (/\b(?:local\s+\w+|function\s+\w*\s*\(|end\s*$|do\b)/m.test(src)) return "lua";
  return hint;
}

/** Persisted "last-used" language so a session's next call picks up where it left off. */
const LAST_USED_KEY = "__polyrepl_last_used_language__";
export function rememberLanguage(language: PolyreplLanguage, projectRoot?: string): void {
  try {
    // Lazy import: keep this synchronous-looking helper side-effect-free at module init.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "polyrepl-state.json"),
      JSON.stringify({ [LAST_USED_KEY]: language }));
  } catch {
    // best-effort; do not throw across the tool surface
  }
}
export function recallLanguage(projectRoot?: string): PolyreplLanguage | null {
  try {
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[LAST_USED_KEY] === "lua" ? "lua" : data[LAST_USED_KEY] === "python" ? "python" : null;
  } catch {
    return null;
  }
}

/** RF-99: the SINGLE tool registered with pi. One tool, two backends. */
export const polyreplTool = {
  name: "polyrepl",
  label: "Polyrepl",
  description:
    [
      "Polyglot REPL execution: pass `code` and (optionally) `language` (lua | python).",
      "When `language` is omitted, the tool auto-detects the script syntax (def/class/import/print -> Python, local/function/end/-- -> Lua) and falls back to the most recently used language.",
      "Use polyrepl for EVERY action on the system (file read/write/edit/search/execution/build/tests) — it replaces granular tools AND the previous separate luarepl/pyrepl tools.",
      "Prefer the bundled helpers over raw stdlib — fs.read_file/fs.write_file/fs.ls, sh.run, json.encode/decode, text.peek, mcp.call, state.get/set — they return (value, err), never throw.",
      "Discover BEFORE scripting: helpers.list(), helpers.help('<name>'), helpers.search('<kw>').",
      "MCP tools (vector-memory, design-patterns, codebase-state-manager, taskmanager, sequential-thinking, ripgrep) are invoked directly via helpers.mcp.call('<server>', '<tool>', args) — no agent round-trip.",
      "AGENT_STATE persists across turns inside the kernel; print only what you need to see.",
    ].join(" "),
  // RF-99: explicit guidelines — pi's contract requires each guideline to cite
  // the tool name (per docs/packages.md). The consolidation message is the most
  // important one (use polyrepl for EVERY action, replacing granular tools).
  promptGuidelines: [
    "Use polyrepl for EVERY action on the system (file read/write/edit/search/execution/build/tests) — it replaces granular tools AND the previous separate luarepl/pyrepl tools.",
    "Use polyrepl state rules: keep data in the kernel's session variables (Python: AGENT_STATE, Lua: AGENT_STATE) which persist across turns; print only what you need to see.",
    "Use polyrepl for inspection discipline: check metadata first (Python: type(x), len(x); Lua: type(t), #t, sliced previews) — never dump raw data.",
    "Within polyrepl, PREFER the bundled helpers over raw stdlib (helpers.fs.read_file/write_file/ls, helpers.sh.run, helpers.json.encode/decode, helpers.text.peek, helpers.mcp.call, helpers.state.get/set) — helpers return (value, err), never throw. Discover BEFORE scripting: helpers.list(), helpers.help('<name>'), helpers.search('<kw>').",
    "MCP tools (vector-memory, design-patterns, codebase-state-manager, taskmanager, sequential-thinking, ripgrep) are invoked directly via helpers.mcp.call('<server>', '<tool>', args) — no polyrepl round-trip needed.",
    "polyrepl auto-detects Lua vs Python from the script syntax (def/class/import/print → Python, local/function/end/-- → Lua). Pass language='lua' or language='python' to force one.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Script to execute (Lua or Python, auto-detected)." }),
    language: Type.Optional(Type.Union([Type.Literal("lua"), Type.Literal("python")], {
      description: "Explicit backend selector. Omit to auto-detect from syntax.",
    })),
    timeout_ms: Type.Optional(Type.Number({ description: "Per-turn timeout in ms (default 60s)." })),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; language?: "lua" | "python"; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }> {
    const projectRoot = ctx?.cwd ?? process.cwd();
    const hinted = recallLanguage(projectRoot) ?? "python";
    const explicit = params.language;
    // Detection: explicit > syntax > hint.
    const language: PolyreplLanguage = explicit ?? detectLanguage(params.code, hinted);
    rememberLanguage(language, projectRoot);
    const delegate = language === "lua" ? luareplTool : pyreplTool;
    // Forward to the underlying tool with the same parameters; AbortSignal passes through.
    return delegate.execute(
      _toolCallId,
      { code: params.code, timeout_ms: params.timeout_ms } as { code: string; timeout_ms?: number },
      signal,
      _onUpdate,
      ctx,
    ) as Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }>;
  },

  renderCall(args: { code?: string; language?: "lua" | "python" }, _theme: Theme): Component {
    // RF-98 standardized header — same shape as luarepl/pyrepl before consolidation.
    const code = typeof args?.code === "string" ? args.code : "";
    const lang = args?.language ?? "auto";
    const bytes = Buffer.byteLength(code, "utf8");
    return new Text(`polyrepl script (${bytes} bytes, ${lang})\n`, 0, 0);
  },

  renderResult(
    result: AgentToolResult<Record<string, unknown>>,
    options: ToolRenderResultOptions | undefined,
    theme: Theme,
  ): Component {
    // Reuse the pyrepl collapsed-preview path (both backends emit the same envelope shape).
    const envelope: string =
      (result.details as { envelope?: string } | undefined)?.envelope ??
      result.content.find((c) => c.type === "text")?.text ??
      "";
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, "python"),
      1,
      1,
      getMarkdownTheme(),
    );
  },
};

export const POLYREPL_VERSION: string = getPolyreplVersion();
