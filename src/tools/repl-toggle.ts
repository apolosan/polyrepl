// RF-100..RF-105 + RF-140 (default REPL): /polyrepl lua|python subdomain +
// session-start default. NO closure state — derived from getActiveTools+setActiveTools.
import type { BuiltinToggleApi } from "./builtin-toggle.js";

export type ReplLanguage = "lua" | "python";

// RF-99: a single consolidated tool handles BOTH languages. The "lua"/"python" hint
// here is a SESSION-LEVEL preference that primes the auto-detect default (last-used
// wins on next call when the script is ambiguous). It does NOT switch tool names
// because there is only one tool registered.
export const REPL_TOOL_NAME: Record<ReplLanguage, string> = {
  lua: "polyrepl",
  python: "polyrepl",
};

/** The default REPL language on first boot / fresh install (RF-140). */
export const DEFAULT_REPL: ReplLanguage = "python";

export interface ReplToggleResult {
  changed: boolean;
  message: string;
  activeRepl?: ReplLanguage;
}

/**
 * RF-99: activate the chosen REPL. After consolidation, `target` and `other` are
 * the SAME tool name ("polyrepl"); the lua/python hint just sets the auto-detect
 * default for this session. The function is now effectively idempotent — it
 * just ensures `polyrepl` is in the active set and reports whether the hint
 * changed (and if it changed, it persists via rememberLanguage() in polyrepl.ts).
 */
export function activateRepl(api: BuiltinToggleApi, lang: ReplLanguage): ReplToggleResult {
  const target = REPL_TOOL_NAME[lang];
  const before = api.getActiveTools();
  const hadTarget = before.includes(target);
  if (hadTarget) {
    return {
      changed: false,
      message: `polyrepl ${lang}: ${target} already active — nothing to do.`,
      activeRepl: lang,
    };
  }
  const next = [...before, target];
  api.setActiveTools(next);
  return {
    changed: true,
    message: `polyrepl ${lang}: ${target} ACTIVE. ${next.length} tools active.`,
    activeRepl: lang,
  };
}

/** RF-101/RF-104: deactivate the chosen REPL. */
export function deactivateRepl(api: BuiltinToggleApi, lang: ReplLanguage): ReplToggleResult {
  const target = REPL_TOOL_NAME[lang];
  const before = api.getActiveTools();
  if (!before.includes(target)) {
    return {
      changed: false,
      message: `polyrepl ${lang}: ${target} already inactive — nothing to do.`,
    };
  }
  const next = before.filter((n) => n !== target);
  api.setActiveTools(next);
  return {
    changed: true,
    message: `polyrepl ${lang}: ${target} DEACTIVATED. ${next.length} tools active.`,
  };
}

/**
 * RF-140: session_start boot helper. Idempotent.
 *  - neither REPL active       → activate the default (Python)
 *  - only the default          → leave as is (default in effect)
 *  - only the other REPL       → leave as is (user explicit override preserved)
 *  - both REPLs active (anomaly) → keep the default and remove the other (anti-lockout)
 */
export function ensureDefaultRepl(api: BuiltinToggleApi): ReplToggleResult {
  const before = api.getActiveTools();
  const target = REPL_TOOL_NAME[DEFAULT_REPL];
  const other = REPL_TOOL_NAME[DEFAULT_REPL === "python" ? "lua" : "python"];
  const hasTarget = before.includes(target);
  const hasOther = before.includes(other);
  // Default already active (alone) — nothing to do.
  if (hasTarget && !hasOther) {
    return {
      changed: false,
      message: `polyrepl default: ${target} already active — nothing to do.`,
      activeRepl: DEFAULT_REPL,
    };
  }
  // User has explicitly chosen the other REPL — respect that, do not override.
  if (!hasTarget && hasOther) {
    return {
      changed: false,
      message: `polyrepl default: ${other} active (user override preserved — default ${target} not auto-activated).`,
    };
  }
  // Both active (anomaly) or neither active — enforce the default via activateRepl.
  return activateRepl(api, DEFAULT_REPL);
}

const REPL_USAGE =
  "usage: /polyrepl lua|python on|off|activate|deactivate (mutually exclusive REPL switching)";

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
