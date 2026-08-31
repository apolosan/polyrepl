// RF-100..RF-105 + RF-140 (default REPL): /polyrepl lua|python subdomain +
// session-start default. NO closure state — derived from getActiveTools+setActiveTools.
// RF-185: lua/python are AUTO-EXCLUSIVE modes of the SINGLE consolidated
// `polyrepl` tool: exactly one language is ON at any time, `/polyrepl <lang> on`
// switches to <lang> (complement auto-off), and `/polyrepl <lang> off` switches
// to the complement — the shared tool itself is NEVER deactivated by a language
// toggle (that would lock out the agent's only action surface, Restriction 1).
import type { BuiltinToggleApi } from "./builtin-toggle.js";
import { rememberLanguage, recallLanguage, rememberToolActive, recallToolActive } from "./polyrepl.js";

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
export function activateRepl(
  api: BuiltinToggleApi,
  lang: ReplLanguage,
  projectRoot?: string,
): ReplToggleResult {
  const target = REPL_TOOL_NAME[lang];
  const other = COMPLEMENT_REPL[lang];
  const before = api.getActiveTools();
  const hadTarget = before.includes(target);
  // RF-LIVE-SWITCH: ALWAYS call api.setActiveTools, even when the tool is
  // already in the active set, so any internal cache pi uses to render the
  // active toolset to the model is invalidated. User-reported bug (2026-08):
  // "/polyrepl python off only updates .agent/polyrepl-state.json; the live
  // session keeps using Python until I exit pi and re-enter." Without this
  // call when hadTarget=true, the model's view of the toolset could remain
  // stale until pi restart. When hadTarget=true we re-apply the SAME list
  // (no-op for active-tools bookkeeping, but a deliberate cache-flush signal).
  const next = hadTarget ? before : [...before, target];
  api.setActiveTools(next);
  // RF-CWD-WRITER: when called from the slash-command path, the caller
  // supplies `ctx.cwd` so the persisted hint lands in the same project root
  // that polyreplTool.execute will read from. When undefined (e.g. legacy
  // callers, ensureDefaultRepl), falls back to process.cwd() (backward
  // compatible with the prior behavior).
  rememberLanguage(lang, projectRoot);
  return hadTarget
    ? {
        changed: false,
        message: `polyrepl ${lang}: ${target} already active — hint updated + activeTools re-applied (${other} auto-off, mutually exclusive; cache-flush ensures live routing reflects the new hint immediately).`,
        activeRepl: lang,
      }
    : {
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
export function deactivateRepl(
  api: BuiltinToggleApi,
  lang: ReplLanguage,
  projectRoot?: string,
): ReplToggleResult {
  const next = COMPLEMENT_REPL[lang];
  const r = activateRepl(api, next, projectRoot);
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
  projectRoot?: string,
): ReplToggleResult | null {
  const lang: ReplLanguage | null =
    parts[0] === "lua" ? "lua" : parts[0] === "python" ? "python" : null;
  if (!lang) return null;
  const action = parts[1];
  if (action !== "on" && action !== "off" && action !== "activate" && action !== "deactivate") {
    throw Object.assign(new Error(REPL_USAGE), { usage: true });
  }
  // Defensive: if a non-string projectRoot is passed, fall back to undefined
  // (rememberLanguage will then use process.cwd()). Mirrors the existing
  // pattern in handleToolActivationSubcommand (RF-189).
  const safeRoot: string | undefined = typeof projectRoot === "string" ? projectRoot : undefined;
  return action === "on" || action === "activate"
    ? activateRepl(api, lang, safeRoot)
    : deactivateRepl(api, lang, safeRoot);
}

// ============================================================================
// RF-189: 5th subdomain of /polyrepl — toggle the polyrepl TOOL itself
// (not the language) in/out of the active set. Aliases: on↔activate, off↔deactivate.
// Idempotent. L3 lockout-prevention: when state is "off", src/index.ts:before_agent_start
// MUST auto-activate builtins + extensions via applyToolActivationGuard.
// ============================================================================

export function handleToolActivationSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
  projectRoot?: string,
): ReplToggleResult | null {
  const action = parts[0];
  if (action !== "on" && action !== "off" && action !== "activate" && action !== "deactivate") {
    return null;
  }
  const wantActive = action === "on" || action === "activate";
  const before = api.getActiveTools();
  const hadTool = before.includes("polyrepl");
  const persistedActive = recallToolActive(projectRoot);
  const isActiveNow = hadTool && persistedActive;

  // Idempotency: if state already matches, no-op + notify.
  if (wantActive && isActiveNow) {
    return {
      changed: false,
      message: "polyrepl tool: already active — no change (idempotent).",
    };
  }
  if (!wantActive && !isActiveNow) {
    return {
      changed: false,
      message: "polyrepl tool: already inactive — no change (idempotent).",
    };
  }

  // Apply change.
  rememberToolActive(wantActive, projectRoot);
  const next = wantActive
    ? [...before, "polyrepl"]
    : before.filter((t) => t !== "polyrepl");
  api.setActiveTools(next);
  return {
    changed: true,
    message: wantActive
      ? `polyrepl tool: ACTIVE (re-added to active set; ${next.length} tools active).`
      : `polyrepl tool: INACTIVE (removed from active set; L3 guard will auto-activate builtins+extensions in before_agent_start). ${next.length} tools active.`,
  };
}
