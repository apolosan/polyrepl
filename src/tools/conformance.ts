// src/tools/conformance.ts
//
// RF-CONF-05: the ONE place that describes, to the model, what every REPL can do.
//
// Why this file exists: until 2026-10-21 each backend carried its own (or no) promptGuidelines.
// Lua/Python documented helpers + MCP + state; JavaScript, shell, Julia and Common Lisp shipped a
// one-liner (or nothing), so the agent discovered the same capabilities only by accident. The six
// texts also drifted every time one of them changed. A single builder keeps the six surfaces in
// conformance and makes the differences explicit DATA (the SPECS table) instead of prose copies.
//
// Only the genuine per-language peculiarities differ: the helper call syntax, the MCP entry point
// (in-process `mcp.call` for Lua/Python/JS; the one-shot CLI functions for Julia/Lisp/shell) and the
// name of the state container. Everything else is verbatim identical.

export type ConformanceLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

interface GuidelineSpec {
  /** Tool name the model invokes. */
  tool: string;
  /** Human language name for the first line. */
  language: string;
  /** State container + persistence note. */
  state: string;
  /** Helper surface, with the canonical dotted names where the backend has them. */
  helpers: string;
  /** MCP entry point, including discovery functions. */
  mcp: string;
}

const SPECS: Record<ConformanceLanguage, GuidelineSpec> = {
  lua: {
    tool: "luarepl",
    language: "Lua",
    state: "global table AGENT_STATE, snapshotted to .agent/snapshots/agent_state.lua every turn",
    helpers: "helpers.fs.read_file / helpers.sh.run / helpers.json.encode / helpers.state.get / helpers.text.peek",
    mcp: "mcp.call('<server>', '<tool>', args), plus mcp.servers() and mcp.tools(server)",
  },
  python: {
    tool: "pyrepl",
    language: "Python",
    state: "kernel dict AGENT_STATE, snapshotted to .agent/snapshots/agent_state.py every turn",
    helpers: "helpers.fs.read_file / helpers.sh.run / helpers.json.encode / helpers.state.get / helpers.text.peek",
    mcp: "mcp.call('<server>', '<tool>', args), plus mcp.servers() and mcp.tools(server)",
  },
  js: {
    tool: "jsrepl",
    language: "JavaScript (Node)",
    state: "global object AGENT_STATE, snapshotted to .agent/snapshots/agent_state.js every turn",
    helpers: "helpers.fs.read_file / helpers.sh.run / helpers.json.encode / helpers.state.get / helpers.text.peek",
    mcp: "await mcp.call('<server>', '<tool>', args), plus mcp.servers() and mcp.tools(server)",
  },
  julia: {
    tool: "juliaRepl",
    language: "Julia",
    state: "Dict AGENT_STATE, synced with the shared .agent/snapshots/agent_state.json every turn",
    helpers: "helpers.fs.read_file / helpers.json.encode / helpers.path.join / helpers.sh.run / helpers.crypto.sha256",
    mcp: "mcp_call(server, tool, args_json), plus mcp_servers() and mcp_tools(server)",
  },
  lisp: {
    tool: "sbclRepl",
    language: "Common Lisp",
    state: "hash-table *agent-state* (alias AGENT_STATE), synced with the shared agent_state.json",
    helpers: "helpers.fs.read-file / helpers.json.encode / helpers.path.join / helpers.sh.run",
    mcp: "(mcp-call \"server\" \"tool\" \"{}\"), plus (mcp-servers) and (mcp-tools \"server\")",
  },
  shell: {
    tool: "shellrepl",
    language: "POSIX shell",
    state: "associative array AGENT_STATE, snapshotted to .agent/snapshots/agent_state.sh every turn",
    helpers: "helpers.* shell functions (fs.read_file / sh.run / json.encode / state.get)",
    mcp: "mcp_call '<server>' '<tool>' '<json>', plus mcp_servers and mcp_tools <server>",
  },
};

/**
 * RF-CONF-05: the six-backend guideline set.
 * Same six lines everywhere; only the SPECS substitution differs, so a capability added here
 * cannot reach one backend and miss the other five.
 */
export function backendGuidelines(language: ConformanceLanguage): string[] {
  const s = SPECS[language];
  return [
    `Use ${s.tool} for ${s.language} work: one turn = one script; ${s.state} — print only what the model must read.`,
    `PREFER helpers over the raw stdlib: ${s.helpers} — discover with the one-shot [HELPERS] catalog (helpers.list / helpers.help / helpers.search); raw stdlib only when no helper matches (never locked).`,
    `Native MCP is available in-script: ${s.mcp}; discovery is free, but exactly ONE tools/call per polyrepl invocation (RF-NMCP-020).`,
    "Inspect before dumping: type / length / sliced previews; [OUTPUT] is the only thing that enters the model context.",
    "timeout_ms: 100..1800000 (per-backend default); raise it for a long script instead of retrying a timed-out turn — the work already ran.",
    "Every turn renders the same sections (ENV, MCP, HELPERS, SITUATION, LEARNING, STATE, INPUT, RECOMMENDED_ACTIONS, OUTPUT, REFLECTION, CONTEXT, END) — the AGENT_STATE snapshot is journaled, not rendered (RF-UX-NODUMP).",
  ];
}

/** RF-CONF-01: one-line tool description suffix shared by the six tools. */
export function backendDescription(language: ConformanceLanguage): string {
  const s = SPECS[language];
  return (
    `Persistent ${s.language} REPL. Same envelope sections and workflow as every other polyrepl backend: ` +
    `AGENT_STATE (${s.state}), bundled helpers, native MCP, per-turn reflection and snapshot dump.`
  );
}
