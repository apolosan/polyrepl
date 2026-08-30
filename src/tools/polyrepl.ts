// RF-99: consolidated `polyrepl` tool — one tool that handles BOTH Lua and Python.
//
// Routing rule (RF-99.override, canonical since 2026-08-29): the active backend
// is decided EXCLUSIVELY by the persisted language hint written by
// `/polyrepl <lang> on|off` (repl-toggle.ts → rememberLanguage → .agent/
// polyrepl-state.json → recallLanguage). An explicit `language` parameter on
// a call overrides the hint. The fallback when no hint exists is DEFAULT_REPL
// ("python"). There is NO content-based detection — sending Lua syntax to a
// Python-active REPL is the agent's mistake and returns a syntax error from
// the Python kernel, by design.
//
// The tool forwards execute() to the underlying luareplTool / pyreplTool so
// envelope semantics, RLM wiring, journal events, and AGENT_STATE persistence
// are shared (no duplicated logic). The tool NAME is `polyrepl`; the
// per-backend tools `luarepl` and `pyrepl` are no longer registered. After
// `/polyrepl lua on` or `/polyrepl python on`, the agent keeps invoking
// `polyrepl` — only the backend it routes to changes. This eliminates the
// model confusion reported in the field: when the agent is in Lua mode it
// was sometimes still invoking `pyrepl` (or vice-versa) because two tools
// shared an identical contract.
//
// RF-184: execute() is READ-ONLY w.r.t. the hint — it never overwrites an
// existing .agent/polyrepl-state.json (first-run bootstrap excepted). Only
// `/polyrepl <lang> on|off` (repl-toggle.ts) writes the mode.
//
// The chosen language is threaded into result.details.polyreplLanguage so
// renderResult can use it for the collapsed preview header without any
// detection or envelope re-parsing.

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
import { DEFAULT_REPL } from "./repl-toggle.js";
// RF-188: static ESM imports — `require()` is undefined in ESM strict mode
// (the project is `"type": "module"`), so the old lazy require() pattern was
// a silent no-op under Node (the runtime that hosts the polyrepl extension).
import * as fs from "node:fs";
import * as path from "node:path";

// RF-67: one-shot [HELPERS] catalog gate (single shared flag for the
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

/** Persisted "last-used" language so a session's next call picks up where it left off. */
const LAST_USED_KEY = "__polyrepl_last_used_language__";
export function rememberLanguage(language: PolyreplLanguage, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "polyrepl-state.json"),
      JSON.stringify({ [LAST_USED_KEY]: language }));
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    // Log and continue — the next recall() will fall back to DEFAULT_REPL.
    console.warn(`polyrepl: failed to persist language hint "${language}"`, e);
  }
}
export function recallLanguage(projectRoot?: string): PolyreplLanguage | null {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[LAST_USED_KEY] === "lua" ? "lua" : data[LAST_USED_KEY] === "python" ? "python" : null;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow).
    // Log and return null so the caller falls back to DEFAULT_REPL.
    console.warn("polyrepl: failed to read language hint", e);
    return null;
  }
}

// ============================================================================
// RF-189: tool activation toggle (5th subdomain of /polyrepl)
// ============================================================================

/** RF-189: persisted "is the polyrepl tool currently active?" flag. */
const TOOL_ACTIVE_KEY = "__polyrepl_tool_active__";

/**
 * RF-189: persist the polyrepl tool active flag.
 * Writes to `.agent/polyrepl-state.json`, preserving other keys (e.g. the
 * language hint from `rememberLanguage`). Visible errors (RF-188 contract).
 */
export function rememberToolActive(active: boolean, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, "polyrepl-state.json");
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[TOOL_ACTIVE_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    console.warn(`polyrepl: failed to persist tool active state "${active}"`, e);
  }
}

/**
 * RF-189: read the persisted tool active flag. Defaults to `true` (active)
 * when the file is missing, unreadable, or the key is absent — the L3
 * guard MUST NOT fire by default; activation must be a deliberate toggle.
 */
export function recallToolActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return true;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[TOOL_ACTIVE_KEY] !== false;
  } catch (e) {
    console.warn("polyrepl: failed to read tool active state", e);
    return true;
  }
}

/** RF-99: the SINGLE tool registered with pi. One tool, two backends. */
export const polyreplTool = {
  name: "polyrepl",
  label: "Polyrepl",
  description:
    [
      "Polyglot REPL execution: pass `code` and (optionally) `language` (lua | python).",
      "When `language` is omitted, the tool routes to the backend selected by the persisted hint (set by `/polyrepl lua on` or `/polyrepl python on`); the fallback when no hint exists is Python.",
      "Use polyrepl for EVERY action on the system (file read/write/edit/search/execution/build/tests) — it replaces granular tools AND the previous separate luarepl/pyrepl tools.",
      "Prefer the bundled helpers over raw stdlib — fs.read_file/fs.write_file/fs.ls, sh.run, json.encode/decode, text.peek, mcp.call, state.get/set — they return (value, err), never throw.",
      "Discover BEFORE scripting: helpers.list(), helpers.help('<name>'), helpers.search('<kw>').",
      "MCP tools are invoked directly via helpers.mcp.call('<server>', '<tool>', args) — no agent round-trip.",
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
    "MCP tools are invoked directly via helpers.mcp.call('<server>', '<tool>', args) — no polyrepl round-trip needed.",
    "polyrepl timeout_ms is parametrizable: min 100 ms, default 120000 ms (2 min), max 1800000 ms (30 min). Raise this when the script is expected to take longer than the default (e.g. npm install, cargo build, multi-step pipelines).",
    "polyrepl routes by STATE: explicit `language` arg (one-shot, never persisted) > persisted hint (set ONLY by `/polyrepl <lang> on|off`) > DEFAULT_REPL (python). There is no content-based detection — sending Lua syntax to a Python-active REPL is the agent's mistake and the Python kernel returns a syntax error. Do NOT pass `language` routinely; omit it so the user's persisted mode decides.",
  ],
  parameters: Type.Object({
    code: Type.String({ description: "Script to execute on the active REPL backend." }),
    language: Type.Optional(Type.Union([Type.Literal("lua"), Type.Literal("python")], {
      description: "Explicit ONE-SHOT backend selector for THIS call only — never changes the persisted mode (only `/polyrepl <lang> on` does). When omitted, the persisted hint decides.",
    })),
    timeout_ms: Type.Optional(
      Type.Integer({
        minimum: 100,
        maximum: 1_800_000,
        description:
          "Per-turn timeout in ms (default 120000; min 100; max 1800000 = 30 min). " +
          "Raise this when the agent has analysed the instruction's complexity and expects a long-running script " +
          "(e.g. multi-step Python pipelines, npm/cargo/maven installs, large test suites).",
      }),
    ),
  }),
  async execute(
    _toolCallId: string,
    params: { code: string; language?: "lua" | "python"; timeout_ms?: number },
    signal?: AbortSignal,
    _onUpdate?: unknown,
    ctx?: { cwd?: string },
  ): Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }> {
    const projectRoot = ctx?.cwd ?? process.cwd();
    const explicit = params.language;
    const hinted = recallLanguage(projectRoot);
    // RF-99.override (cycle 2026-08-29, third iteration): STATE is the
    // sole source of truth for which backend receives a polyrepl call.
    // There is NO content-based detection: sending Lua syntax to a
    // Python-active REPL is the agent's mistake and the Python REPL
    // returns a syntax error (which is correct). The priority chain is:
    //   1. explicit `params.language`  (per-call override, optional)
    //   2. persisted hint             (set by /polyrepl <lang> on)
    //   3. DEFAULT_REPL                (python, per RF-140)
    const language: PolyreplLanguage = explicit ?? (hinted ?? DEFAULT_REPL);
    // RF-184: the /polyrepl toggle is the SOLE writer of the persisted hint.
    // An explicit per-call `language` is a ONE-SHOT override — it MUST NOT
    // rewrite the hint (regression: one explicit language="lua" call used to
    // poison .agent/polyrepl-state.json so EVERY later call routed to Lua
    // despite `/polyrepl python on`). The only write here is the first-run
    // bootstrap when no hint file exists yet.
    if (hinted === null) rememberLanguage(language, projectRoot);
    const delegate = language === "lua" ? luareplTool : pyreplTool;
    // Forward to the underlying tool; AbortSignal passes through.
    const delegateResult = (await delegate.execute(
      _toolCallId,
      { code: params.code, timeout_ms: params.timeout_ms } as { code: string; timeout_ms?: number },
      signal,
      _onUpdate,
      ctx,
    )) as { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
    // Thread the chosen language into result.details so renderResult can
    // render the correct collapsed preview header WITHOUT any detection:
    // it simply observes the same hint variable (`/polyrepl <lang> on|off`)
    // that already decided the routing.
    return {
      content: delegateResult.content,
      details: { ...delegateResult.details, polyreplLanguage: language },
    };
  },

  renderCall(_args: { code?: string; language?: "lua" | "python" }, _theme: Theme): Component {
    return new Text("polyrepl", 0, 0);
  },

  renderResult(
    result: AgentToolResult<Record<string, unknown>>,
    options: ToolRenderResultOptions | undefined,
    theme: Theme,
  ): Component {
    // Read the language directly from details — the same hint variable that
    // drove the routing decision in execute() — and pass it to the preview
    // builder. No detection, no envelope parsing, no re-derivation.
    const details = result.details as
      | { envelope?: string; polyreplLanguage?: PolyreplLanguage }
      | undefined;
    const envelope: string =
      details?.envelope ??
      result.content.find((c) => c.type === "text")?.text ??
      "";
    const language: PolyreplLanguage = details?.polyreplLanguage ?? DEFAULT_REPL;
    const COLLAPSE_MIN_LINES = 25;
    const expanded = options?.expanded ?? envelope.split("\n").length <= COLLAPSE_MIN_LINES;
    return new Markdown(
      expanded ? envelope : buildCollapsedPreview(envelope, language),
      1,
      1,
      getMarkdownTheme(),
    );
  },
};

export const POLYREPL_VERSION: string = getPolyreplVersion();
