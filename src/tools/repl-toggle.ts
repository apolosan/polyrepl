// RF-100..RF-105 + RF-140 (default REPL) + RF-189 (tool activation) +
// RF-185 (auto-exclusive REPL modes) + RF-324 (i18n) + RF-SH-023/025 (SHELL):
// /polyrepl lua|python|js|julia|lisp|shell subdomain (SHELL added by SHREPL_PLAN,
// 6th REPL, opt-in via __polyrepl_shell_active__ in .agent/polyrepl-state.json).
//
// NO closure state — derived from getActiveTools+setActiveTools. All user-facing
// messages are routed through t() (i18n); the builtin-toggle handler prefixes
// success/idempotent notifications with [LUAREPL]/[PYREPL] per RF-335.
import type { BuiltinToggleApi } from "./builtin-toggle.js";
import { t } from "../i18n/index.js";
import { rememberLanguage, recallLanguage, rememberToolActive, recallToolActive } from "./polyrepl.js";

const BACKEND_LABELS: Record<ReplLanguage, string> = {
  lua: 'LUAREPL', python: 'PYREPL', js: 'JSREPL', julia: 'JULIAREPL', lisp: 'LISPREPL', shell: 'SHREPL',
};

export type ReplLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";

// RF-99: a single consolidated tool handles BOTH languages. The "lua"/"python"
// hint is the SESSION-LEVEL mode that decides which backend runs the next call.
// It does NOT switch tool names because there is only one tool registered.
export const REPL_TOOL_NAME: Record<ReplLanguage, string> = {
  lua: "polyrepl",
  python: "polyrepl",
  js: "polyrepl", julia: "polyrepl", lisp: "polyrepl",
  // RF-SH-023/SHREPL_PLAN audit: 6th REPL still goes through the single tool.
  shell: "polyrepl",
};

/**
 * The default REPL language on first boot / fresh install.
 *
 * RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md, 2026-11-03): the shipped default is now
 * **js** on every platform — the profile the user asked for (`polyrepl js on`). Node is the
 * one runtime pi itself already requires, so the JSREPL bridge needs no interpreter
 * discovery, no uv resolution and no kernel boot. This supersedes RF-140 (SHREPL on Linux,
 * amended 2026-10-15) and its Python fallback elsewhere; both backends stay reachable with
 * `/polyrepl shell on` and `/polyrepl python on`.
 */
export const DEFAULT_REPL: ReplLanguage = "js";

/** RF-185: the auto-exclusive complement of each language. */
export const COMPLEMENT_REPL: Record<ReplLanguage, ReplLanguage> = {
  lua: "python",
  python: "lua",
  js: "python", julia: "python", lisp: "python",
  // RF-SH-023: shell off → auto-switch to lua (preserves a usable REPL).
  shell: "lua",
};

export interface ReplToggleResult {
  changed: boolean;
  message: string;
  activeRepl?: ReplLanguage;
}

/**
 * RF-99/RF-185: activate the chosen REPL language. The toggle persists the
 * language hint via rememberLanguage() and ensures `polyrepl` is in the active
 * set. The message is rendered in the ACTIVE locale so the user reads about
 * the switch in their own language; the builtin-toggle handler prefixes the
 * tag [LUAREPL]/[PYREPL] (RF-335).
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
  // active toolset to the model is invalidated.
  const next = hadTarget ? before : [...before, target];
  api.setActiveTools(next);
  rememberLanguage(lang, projectRoot);
  return hadTarget
    ? {
        changed: false,
        message: t("repl.selected", { label: BACKEND_LABELS[lang] }),
        activeRepl: lang,
      }
    : {
        changed: true,
        message: t("repl.selected", { label: BACKEND_LABELS[lang] }),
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
    message: t("repl.selected", { label: BACKEND_LABELS[next] }),
  };
}

/**
 * RF-140/RF-186: session_start boot helper. Idempotent.
 *  - polyrepl tool active   → no-op: the persisted hint (user's explicit
 *                             choice) is PRESERVED — session_start never
 *                             rewrites it (RF-186).
 *  - polyrepl tool inactive → activate the default (SHREPL on Linux; see
 *                             DEFAULT_REPL) and bootstrap the hint (RF-140).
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
  "usage: /polyrepl lua|python|js|julia|lisp|shell|bash on|off|activate|deactivate (auto-exclusive: on = switch to <lang>; off = switch to its complement; the polyrepl tool is never deactivated; shell default = OFF per SHREPL_PLAN audit)";

export function handleReplSubcommand(
  parts: string[],
  api: BuiltinToggleApi,
  projectRoot?: string,
): ReplToggleResult | null {
  // RF-794: "javascript" is an alias for "js" (full word vs short form)
  const raw = parts[0];
  // RF-SH-025 + SHREPL_PLAN: "bash" and "sh" are aliases for the shell REPL.
  const normalized = raw === "javascript" ? "js" : (raw === "bash" || raw === "sh" ? "shell" : raw);
  const lang: ReplLanguage | null =
    normalized === "lua" ? "lua" :
    normalized === "python" ? "python" :
    normalized === "js" ? "js" :
    normalized === "julia" ? "julia" :
    normalized === "lisp" ? "lisp" :
    normalized === "shell" ? "shell" : null;
  if (!lang) return null;
  const action = parts[1];
  if (action !== "on" && action !== "off" && action !== "activate" && action !== "deactivate") {
    throw Object.assign(new Error(REPL_USAGE), { usage: true });
  }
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
  // F-REPLCORE-04: the PERSISTED flag is the single source of truth (RF-TOGGLE-IMMEDIATE).
  // Conjoining it with the live set (`hadTool && persistedActive`) produced three wrong
  // answers: (A) tool absent + flag true → "already inactive" WITHOUT persisting the OFF,
  // so the lockout guard re-added the tool next turn (the user's OFF was silently dropped);
  // (C) tool present + flag false → "already inactive" while the set still held polyrepl;
  // (E) tool present + flag false → /polyrepl on appended a SECOND polyrepl entry.
  const persistedActive = recallToolActive(projectRoot);
  const alreadyPersisted = persistedActive === wantActive;
  const alreadyInSet = wantActive ? hadTool : !hadTool;

  // Idempotency: only when BOTH the persisted flag and the live set already agree.
  if (alreadyPersisted && alreadyInSet) {
    return {
      changed: false,
      message: wantActive ? t("tool.alreadyActive") : t("tool.alreadyInactive"),
    };
  }

  // Always persist the requested value, then reconcile the active set (de-duplicated).
  rememberToolActive(wantActive, projectRoot);
  const next = wantActive ? dedupeTools([...before, "polyrepl"]) : before.filter((tt) => tt !== "polyrepl");
  const setChanged = !sameTools(before, next);
  if (setChanged) api.setActiveTools(next);
  return {
    changed: true,
    message: wantActive
      ? t("tool.active", { total: next.length })
      : t("tool.inactive", { total: next.length }),
  };
}

/** Drop repeated names, keeping the FIRST occurrence (order of the live set). */
function dedupeTools(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/** Positional equality: the active set is an ordered list, so order matters. */
function sameTools(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((name, index) => name === b[index]);
}
