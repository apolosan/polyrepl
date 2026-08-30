// RF-100..RF-105 + RF-140 (default REPL): /polyrepl lua|python subdomain +
// session-start default. NO closure state — derived from getActiveTools+setActiveTools.
// RF-185: lua/python are AUTO-EXCLUSIVE modes of the SINGLE consolidated
// `polyrepl` tool: exactly one language is ON at any time, `/polyrepl <lang> on`
// switches to <lang> (complement auto-off), and `/polyrepl <lang> off` switches
// to the complement — the shared tool itself is NEVER deactivated by a language
// toggle (that would lock out the agent's only action surface, Restriction 1).
import type { BuiltinToggleApi } from "./builtin-toggle.js";
import { rememberLanguage, recallLanguage } from "./polyrepl.js";

export type ReplLanguage = "lua" | "python";

// RF-99: a single consolidated tool handles BOTH languages. The "lua"/"python"
// hint is the SESSION-LEVEL mode that decides which backend runs the next call.
// It does NOT switch tool names because there is only one tool registered.
export const REPL_TOOL_NAME: Record<ReplLanguage, string> = {
  lua: "polyrepl",
  python: "polyrepl",
};

/** The default REPL language on first boot / fresh install (RF-140). */
export const DEFAULT_REPL: ReplLanguage = "python";

/** RF-185: the auto-exclusive complement of each language. */
export const COMPLEMENT_REPL: Record<ReplLanguage, ReplLanguage> = {
  lua: "python",
  python: "lua",
};

export interface ReplToggleResult {
  changed: boolean;
  message: string;
  activeRepl?: ReplLanguage;
}

/**
 * RF-99/RF-185: activate the chosen REPL language. `target` and `other` are the
 * SAME tool name ("polyrepl"); the toggle persists the language hint via
 * rememberLanguage() so subsequent polyrepl calls honor the user's choice, and
 * ensures `polyrepl` is in the active set. The message reports the complement
 * as auto-off so the mutual exclusion is visible to the user.
 */
export function activateRepl(api: BuiltinToggleApi, lang: ReplLanguage): ReplToggleResult {
  const target = REPL_TOOL_NAME[lang];
  const other = COMPLEMENT_REPL[lang];
  const before = api.getActiveTools();
  const hadTarget = before.includes(target);
  if (hadTarget) {
    // Tool already active, but the user may have switched modes. Persist the
    // hint unconditionally so the next polyrepl call honors the new default.
    rememberLanguage(lang);
    return {
      changed: false,
      message: `polyrepl ${lang}: ${target} already active — hint updated (${other} auto-off, mutually exclusive).`,
      activeRepl: lang,
    };
  }
  const next = [...before, target];
  api.setActiveTools(next);
  rememberLanguage(lang);
  return {
    changed: true,
    message: `polyrepl ${lang}: ${target} ACTIVE (${other} auto-off, mutually exclusive). ${next.length} tools active.`,
    activeRepl: lang,
  };
}

/**
 * RF-185: "off" is auto-exclusive — there is exactly ONE REPL language ON at
 * any time, so turning <lang> off means turning its complement on. The shared
 * `polyrepl` tool is NEVER removed from the active set by a language toggle:
 * with the consolidated tool, that would deactivate BOTH backends at once and
 * lock out the agent's only action surface.
 */
export function deactivateRepl(api: BuiltinToggleApi, lang: ReplLanguage): ReplToggleResult {
  const next = COMPLEMENT_REPL[lang];
  const r = activateRepl(api, next);
  return {
    ...r,
    message: `polyrepl ${lang}: OFF -> ${next} ON (auto-exclusive; the polyrepl tool stays active). ${r.message}`,
  };
}

/**
 * RF-140/RF-186: session_start boot helper. Idempotent.
 *  - polyrepl tool active   → no-op: the persisted hint (user's explicit
 *                             choice) is PRESERVED — session_start never
 *                             rewrites it (RF-186).
 *  - polyrepl tool inactive → activate the default (Python) and bootstrap the
 *                             hint (RF-140).
 */
export function ensureDefaultRepl(api: BuiltinToggleApi): ReplToggleResult {
  const before = api.getActiveTools();
  const target = REPL_TOOL_NAME[DEFAULT_REPL];
  if (before.includes(target)) {
    return {
      changed: false,
      message: `polyrepl default: ${target} already active — persisted hint preserved (no clobber).`,
      activeRepl: recallLanguage() ?? DEFAULT_REPL,
    };
  }
  return activateRepl(api, DEFAULT_REPL);
}

const REPL_USAGE =
  "usage: /polyrepl lua|python on|off|activate|deactivate (auto-exclusive: on = switch to <lang>; off = switch to the complement; the polyrepl tool is never deactivated)";

export function handleReplSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
): ReplToggleResult | null {
  const lang: ReplLanguage | null =
    parts[0] === "lua" ? "lua" : parts[0] === "python" ? "python" : null;
  if (!lang) return null;
  const action = parts[1];
  if (action !== "on" && action !== "off" && action !== "activate" && action !== "deactivate") {
    throw Object.assign(new Error(REPL_USAGE), { usage: true });
  }
  return action === "on" || action === "activate"
    ? activateRepl(api, lang)
    : deactivateRepl(api, lang);
}
