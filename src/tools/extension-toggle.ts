// RF-28/RF-29/RF-30/RNF-07: toggles tools from OTHER extensions/MCP via /luarepl extensions.
// Mirrors builtin-toggle.ts: NO closure state — always derived from
// getActiveTools+getAllTools (idempotent and /reload-proof).
// Classification (SDK v0.84.3 evidence):
//   - built-ins: sourceInfo.source === "builtin"            (agent-session.js L2050)
//   - extensions: any other source ("local", package...)   (loader.js L447)
// Anti-lockout (RF-30): the `luarepl` tool itself is never a target.
import type { BuiltinToggleApi, ToggleResult } from "./builtin-toggle.js";

/** Tools protected from the extensions toggle — lockout would break self-control. */
const PROTECTED = new Set(["luarepl"]);

function otherExtensionNames(api: BuiltinToggleApi): Set<string> {
  return new Set(
    api
      .getAllTools()
      .filter((t) => t.sourceInfo?.source !== "builtin" && !PROTECTED.has(t.name))
      .map((t) => t.name),
  );
}

/** RF-28: remove tools from other extensions/MCP from the active set; luarepl and built-ins stay. */
export function deactivateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = api.getActiveTools();
  const next = active.filter((n) => !targets.has(n));
  if (next.length === active.length) {
    return { changed: false, message: "luarepl extensions: nothing to deactivate — all already inactive." };
  }
  api.setActiveTools(next);
  const removed = active.length - next.length;
  return {
    changed: true,
    message: `luarepl extensions: ${removed} tool(s) from other extensions DEACTIVATED; ${next.length} active (luarepl + built-ins).`,
  };
}

/** RF-29: re-add the other-extensions tools to the active set, preserving the current selection. */
export function activateExtensions(api: BuiltinToggleApi): ToggleResult {
  const targets = otherExtensionNames(api);
  const active = new Set(api.getActiveTools());
  const missing = [...targets].filter((n) => !active.has(n));
  if (missing.length === 0) {
    return { changed: false, message: "luarepl extensions: nothing to restore — all already active." };
  }
  const next = [...active, ...missing];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `luarepl extensions: ${missing.length} tool(s) from other extensions RESTORED; ${next.length} active in total.`,
  };
}

const EXT_USAGE =
  "usage: /luarepl extensions activate|deactivate (activates/restores or deactivates the tools from OTHER extensions/MCP; luarepl and built-ins are unaffected)";

/**
 * Routes the `extensions` subcommand inside the /luarepl command.
 * Returns null if args do not belong to this domain (the caller decides fallback).
 * Throws with a usage message for invalid action (wrong args).
 */
export function handleExtensionSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
): ToggleResult | null {
  if (parts[0] !== "extensions") return null;
  if (parts[1] !== "activate" && parts[1] !== "deactivate") {
    throw Object.assign(new Error(EXT_USAGE), { usage: true });
  }
  return parts[1] === "deactivate"
    ? deactivateExtensions(api)
    : activateExtensions(api);
}
