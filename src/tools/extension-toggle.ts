// RF-120/RF-121/RF-122/RNF-07: toggle tools from OTHER extensions/MCP via /polyrepl extension.
// Mirrors builtin-toggle.ts: NO closure state — always derived from
// getActiveTools+getAllTools (idempotent and /reload-proof).
// Classification (SDK v0.84.3 evidence):
//   - built-ins: sourceInfo.source === "builtin"            (agent-session.js L2050)
//   - extensions: any other source ("local", package...)   (loader.js L447)
// Anti-lockout (RF-122): the polyrepl tools (luarepl, pyrepl) are never a target.
import type { BuiltinToggleApi, ToggleResult } from "./builtin-toggle.js";

/** Tools protected from the extension toggle — lockout would break self-control. */
// RF-99: only the consolidated `polyrepl` tool is protected — the previous
// `luarepl` and `pyrepl` tools no longer exist (consolidated into polyrepl).
const PROTECTED = new Set(["polyrepl"]);

function otherExtensionNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source !== "builtin" && !PROTECTED.has(t.name))
      .map((t) => t.name),
  );
}

/** RF-120: remove tools from other extensions/MCP from the active set; polyrepl tools + built-ins stay. */
export function deactivateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !targets.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "polyrepl extension: nothing to deactivate — all already inactive." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `polyrepl extension: ${removed} tool(s) from other extensions DEACTIVATED; ${next.length} active (polyrepl tools + built-ins).`,
  };
}

/** RF-121: re-add the other-extension tools to the active set, preserving the current selection. */
export function activateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...targets].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "polyrepl extension: nothing to restore — all already active." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `polyrepl extension: ${missing.length} tool(s) from other extensions RESTORED; ${next.length} active in total.`,
  };
}

const EXT_USAGE =
  "usage: /polyrepl extension activate|on|deactivate|off (activates/restores or deactivates the tools from OTHER extensions/MCP; polyrepl tools and built-ins are unaffected)";

/**
 * Routes the `extension` subcommand inside the /polyrepl command (singular per user spec).
 * Returns null if args do not belong to this domain (the caller decides fallback).
 * Throws with a usage message for invalid action (wrong args).
 */
export function handleExtensionSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
): ToggleResult | null {
  if (parts[0] !== "extension") return null;
  const action = parts[1];
  if (action !== "activate" && action !== "on" && action !== "deactivate" && action !== "off") {
    throw Object.assign(new Error(EXT_USAGE), { usage: true });
  }
  return action === "activate" || action === "on"
    ? activateExtensions(api)
    : deactivateExtensions(api);
}
