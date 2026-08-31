// RF-10/RF-11/RF-12/RF-100..RF-105/RNF-07: meta-command /polyrepl.
// Subdomains:
//   - builtin   activate|on | deactivate|off      (pi built-in tools)
//   - extension activate|on | deactivate|off      (tools from OTHER extensions/MCP)
//   - lua       activate|on | deactivate|off      (REPL mode switch — auto-exclusive with python)
//   - python    activate|on | deactivate|off      (REPL mode switch — auto-exclusive with lua)
// Mirrors builtin-toggle.ts: NO closure state — the mode is always derived
// from getActiveTools + getAllTools (idempotent and /reload-proof).
// COMMAND != TOOL `polyrepl` (consolidated since RF-99).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { handleExtensionSubcommand } from "./extension-toggle.js";
import { handleReplSubcommand, handleToolActivationSubcommand } from "./repl-toggle.js";

export interface BuiltinToggleApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  setActiveTools(names: string[]): void;
}

export interface ToggleResult {
  changed: boolean;
  message: string;
}

// Re-exports so tests and consumers can import the polyrepl subdomain handlers
// from the central `builtin-toggle` module (the single source of truth for
// `/polyrepl ...` command routing, per RF-189).
export { handleToolActivationSubcommand } from "./repl-toggle.js";
export { handleExtensionSubcommand } from "./extension-toggle.js";

function builtinNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source === "builtin")
      .map((t) => t.name),
  );
}

/** RF-110: remove built-ins from the active set; extensions/MCP/polyrepl stay. */
export function deactivateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !builtins.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "polyrepl builtin: already deactivated — nothing to do." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `polyrepl builtin: ${removed} built-in tool(s) DEACTIVATED; ${next.length} active (polyrepl tools + extensions/MCP).`,
  };
}

/** RF-111: re-add built-ins to the active set, preserving the current selection. */
export function activateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...builtins].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "polyrepl builtin: nothing to restore — all already active." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `polyrepl builtin: ${missing.length} built-in tool(s) RESTORED; ${next.length} active in total.`,
  };
}

const USAGE =
  "usage: /polyrepl builtin|extension|lua|python activate|on|deactivate|off (alias: on=activate, off=deactivate)";

const HELP = [
  "polyrepl — pi coding agent tool manager + REPL language switcher",
  "",
  "Usage:",
  "  /polyrepl                                  Show this help + deactivate built-ins and extensions",
  "  /polyrepl builtin activate|on              Restore pi built-in tools",
  "  /polyrepl builtin deactivate|off           Remove built-in tools (extensions + polyrepl tool remain)",
  "  /polyrepl extension activate|on            Restore tools from other extensions/MCP",
  "  /polyrepl extension deactivate|off         Remove tools from other extensions/MCP (polyrepl tool remains)",
  "  /polyrepl lua activate|on                  Switch the single polyrepl tool to the Lua backend (python auto-off)",
  "  /polyrepl lua deactivate|off               Switch AWAY from Lua (python auto-on — auto-exclusive)",
  "  /polyrepl python activate|on               Switch the single polyrepl tool to the Python backend (lua auto-off)",
  "  /polyrepl python deactivate|off            Switch AWAY from Python (lua auto-on — auto-exclusive)",
  "",
  "Default behaviour (no arguments):",
  "  Deactivates built-ins + extensions — only the consolidated polyrepl tool stays active.",
  "",
  "REPL switching is auto-exclusive: exactly ONE language mode is ON at any time.",
  "There is a single consolidated polyrepl tool; lua/python select which backend it routes to.",
  "The polyrepl tool itself is NEVER deactivated by language toggles (no REPL lockout).",
].join("\n");

/** Registers the /polyrepl command. */
export function registerPolyreplCommand(api: ExtensionAPI): void {
  api.registerCommand("polyrepl", {
    description:
      "Controls pi tools and switches the single consolidated polyrepl tool between the Lua and Python backends: '/polyrepl builtin|extension|lua|python activate|on|deactivate|off'. The polyrepl tool is preserved by builtin/extension toggles; lua/python modes are auto-exclusive (activating one switches the other off).",
    handler: async (args, ctx) => {
      const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
      const notify = (msg: string, level?: string): void => {
        (ctx as { ui?: { notify(m: string, l?: string): void } } | undefined)?.ui?.notify(msg, level);
      };
      // No arguments: help + defaults (RF-130: deactivate built-ins + extensions)
      if (parts.length === 0) {
        notify(HELP, "info");
        const builtinResult = deactivateBuiltins(api);
        const extResult = handleExtensionSubcommand(["extension", "deactivate"], api);
        const msgs = [builtinResult.message];
        if (extResult) msgs.push(extResult.message);
        notify(msgs.join("\n"), "info");
        return;
      }
      // RF-189: bare on|off|activate|deactivate subdomain (tool activation toggle)
      if (parts[0] === "on" || parts[0] === "off" || parts[0] === "activate" || parts[0] === "deactivate") {
        try {
          const r = handleToolActivationSubcommand(parts, api);
          if (!r) throw Object.assign(new Error(USAGE), { usage: true });
          notify(r.message, r.changed ? "info" : "warning");
        } catch (e) {
          notify((e as Error).message, "warning");
        }
        return;
      }
      // RF-100..RF-105: lua|python subdomain (REPL switching)
      if (parts[0] === "lua" || parts[0] === "python") {
        try {
          // RF-CWD-WRITER: extract ctx.cwd from pi's runtime and forward it
          // to the writer so the persisted hint lands in the same project
          // root that polyreplTool.execute will read from. Falls back to
          // process.cwd() when ctx.cwd is absent (backward compat with any
          // future caller that does not supply a cwd).
          const projectRoot =
            (ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
          const r = handleReplSubcommand(parts, api, projectRoot);
          if (!r) throw Object.assign(new Error(USAGE), { usage: true });
          notify(r.message, r.changed ? "info" : "warning");
        } catch (e) {
          notify((e as Error).message, "warning");
        }
        return;
      }
      // RF-120..RF-122: extension subdomain (singular "extension" per user spec)
      if (parts[0] === "extension") {
        try {
          const extResult = handleExtensionSubcommand(parts, api) ?? {
            changed: false,
            message: "usage: /polyrepl extension activate|on|deactivate|off",
          };
          notify(extResult.message, extResult.changed ? "info" : "warning");
        } catch (e) {
          notify((e as Error).message, "warning");
        }
        return;
      }
      // RF-110..RF-112: builtin subdomain (with on/off aliases)
      if (
        parts[0] !== "builtin" ||
        (parts[1] !== "activate" &&
          parts[1] !== "on" &&
          parts[1] !== "deactivate" &&
          parts[1] !== "off")
      ) {
        notify(USAGE, "warning");
        return;
      }
      const result =
        parts[1] === "activate" || parts[1] === "on"
          ? activateBuiltins(api)
          : deactivateBuiltins(api);
      notify(result.message, result.changed ? "info" : "warning");
    },
  });
}


/**
 * RF-12: per-turn guard injected by the factory — applies `deactivate` on every
 * turn (product invariant: no agent turn runs with builtins active). The guard
 * is set once at session_start and fired on every `before_agent_start`. The
 * RF-99 consolidation keeps this in builtin-toggle.ts (where the toggle logic
 * lives), not on the individual tool module.
 */
let builtinGuard: (() => void) | null = null;
export function setBuiltinGuard(fn: () => void): void {
  builtinGuard = fn;
}
export function getBuiltinGuard(): (() => void) | null {
  return builtinGuard;
}
