// RF-10/RF-11/RF-12/RNF-07: toggle pi's built-in tools via the /luarepl command.
// RF-28/RF-29/RF-30: extra `extensions` domain (tools from other extensions/MCP),
// delegated to extension-toggle.ts. NO closure state: the mode is always derived
// from getActiveTools + getAllTools (idempotent and /reload-proof).
// COMMAND != TOOL `luarepl`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { handleExtensionSubcommand } from "./extension-toggle.js";

export interface BuiltinToggleApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
  setActiveTools(names: string[]): void;
}

export interface ToggleResult {
  changed: boolean;
  message: string;
}

function builtinNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source === "builtin")
      .map((t) => t.name),
  );
}

/** RF-10: remove built-ins from the active set; extensions/MCP/luarepl stay. */
export function deactivateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !builtins.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "luarepl builtin: already deactivated — nothing to do." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `luarepl builtin: ${removed} built-in tool(s) DEACTIVATED; ${next.length} active (luarepl + extensions/MCP).`,
  };
}

/** RF-11: re-add built-ins to the active set, preserving the current selection. */
export function activateBuiltins(api: BuiltinToggleApi): ToggleResult {
  const builtins = builtinNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...builtins].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "luarepl builtin: nothing to restore — all already active." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `luarepl builtin: ${missing.length} built-in tool(s) RESTORED; ${next.length} active in total.`,
  };
}

const USAGE =
  "usage: /luarepl builtin activate|deactivate | /luarepl extensions activate|deactivate";

const HELP = [
  "luarepl — pi coding agent tool manager",
  "",
  "Usage:",
  "  /luarepl                          Show this help + deactivate built-ins and extensions",
  "  /luarepl builtin activate         Restore pi built-in tools",
  "  /luarepl builtin deactivate       Remove built-in tools (extensions + luarepl remain)",
  "  /luarepl extensions activate      Restore tools from other extensions/MCP",
  "  /luarepl extensions deactivate    Remove tools from other extensions/MCP (luarepl remains)",
  "",
  "Default behaviour (no arguments):",
  "  Deactivates built-ins + extensions — only the luarepl tool stays active.",
  "",
  "The luarepl tool is NEVER affected by these commands.",
].join("\n");

/** Registers the /luarepl command (COMMAND — do not confuse with the `luarepl` tool). */
export function registerBuiltinToggleCommand(api: ExtensionAPI): void {
  api.registerCommand("luarepl", {
    description:
      "Controls pi tools: '/luarepl builtin deactivate|activate' (built-in tools) or '/luarepl extensions deactivate|activate' (tools from OTHER extensions/MCP; the luarepl tool is preserved).",
    handler: async (args, ctx) => {
      const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
      const notify = (msg: string, level?: string): void => {
        (ctx as { ui?: { notify(m: string, l?: string): void } } | undefined)?.ui?.notify(msg, level);
      };
      // No arguments: help + defaults (RF-30: deactivate built-ins + extensions)
      if (parts.length === 0) {
        notify(HELP, "info");
        const builtinResult = deactivateBuiltins(api);
        const extResult = handleExtensionSubcommand(["extensions", "deactivate"], api);
        const msgs = [builtinResult.message];
        if (extResult) msgs.push(extResult.message);
        notify(msgs.join("\n"), "info");
        return;
      }
      // RF-28/29/30: the `extensions` domain is routed to extension-toggle.
      if (parts[0] === "extensions") {
        try {
          const extResult = handleExtensionSubcommand(parts, api) ?? {
            changed: false,
            message: "usage: /luarepl extensions activate|deactivate",
          };
          notify(extResult.message, extResult.changed ? "info" : "warning");
        } catch (e) {
          notify((e as Error).message, "warning");
        }
        return;
      }
      if (parts[0] !== "builtin" || (parts[1] !== "activate" && parts[1] !== "deactivate")) {
        notify(USAGE, "warning");
        return;
      }
      const result =
        parts[1] === "deactivate" ? deactivateBuiltins(api) : activateBuiltins(api);
      notify(result.message, result.changed ? "info" : "warning");
    },
  });
}
