// RF-1100: the `onlyTool` mode flag.
//
// The flag lives in the SHARED state file `.agent/polyrepl-state.json`, next to the
// language hint, the learner flag and the UI locale. Every writer merges (siblings
// are preserved); the reader fails CLOSED to OFF so a corrupt file can never silently
// ENABLE the mode. There is deliberately NO in-memory cache: the file is the single
// source of truth, which is what makes the toggle take effect on the very next
// polyrepl invocation (RF-631 discipline).
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Reserved key inside `.agent/polyrepl-state.json`. `false` = the legacy REPL script
 * mode; the ABSENT key means the default, TOOL-CALL MODE.
 */
export const ONLY_TOOL_KEY = "__polyrepl_only_tool__";
/** State file shared by the language hint, the tool-active flag and this one. */
export const ONLY_TOOL_STATE_FILE = "polyrepl-state.json";

/** Parsed `/polyrepl onlyTool ...` subcommand. */
export type OnlyToolToggle =
  | { kind: "onlyTool"; state: "on" | "off" | "status" | "invalid" }
  | { kind: "none" };

/**
 * Pure router for the `onlyTool` subdomain: `on`, `off`, bare (=status) and anything
 * else is reported as invalid — never silently toggled. Any other subdomain returns
 * `none` so the existing paths stay untouched.
 */
export function parseOnlyToolToggle(raw: string | undefined): OnlyToolToggle {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { kind: "none" };
  const head = (tokens[0] ?? "").toLowerCase().replace(/-/g, "");
  if (head !== "onlytool") return { kind: "none" };
  if (tokens.length === 1) return { kind: "onlyTool", state: "status" };
  if (tokens.length === 2) {
    const verb = (tokens[1] ?? "").toLowerCase();
    if (verb === "on") return { kind: "onlyTool", state: "on" };
    if (verb === "off") return { kind: "onlyTool", state: "off" };
  }
  return { kind: "onlyTool", state: "invalid" };
}

function statePath(root: string): string {
  return path.join(root, ".agent", ONLY_TOOL_STATE_FILE);
}

/**
 * The project root of the CURRENT pi session. The tool description getter has no
 * `ctx`, so it resolves the mode from this root instead of the process cwd — a
 * session opened in another directory must see its own state, not the repo's.
 */
let sessionRoot: string | undefined;

/** Remember the session's project root (called from the `session_start` hook). */
export function rememberOnlyToolRoot(root: string | undefined): void {
  sessionRoot = root && root !== "" ? root : undefined;
}

/** The current session root, if one was remembered. */
export function recallOnlyToolRoot(): string | undefined {
  return sessionRoot;
}

/**
 * Persist the flag, preserving every sibling key. The write is atomic (tmp + rename)
 * so an interrupted process can never leave a half-written state file behind, and a
 * concurrent writer of another key cannot lose it.
 */
export function rememberOnlyTool(active: boolean, projectRoot?: string): void {
  const root = projectRoot ?? process.cwd();
  const dir = path.join(root, ".agent");
  const target = statePath(root);
  let existing: Record<string, unknown> = {};
  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    }
  } catch (parseErr) {
    // Surface corruption (RF-188) but never lose the turn: start from an empty map.
    console.warn("polyrepl: polyrepl-state.json is corrupt; preserving what we can", parseErr);
  }
  const merged: Record<string, unknown> = { ...existing, [ONLY_TOOL_KEY]: active };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged));
    fs.renameSync(tmp, target);
  } catch (e) {
    console.warn(`polyrepl: failed to persist onlyTool active state "${active}"`, e);
  }
}

/**
 * Read the mode. RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped default is now
 * **SCRIPT MODE** — the profile the user asked for (`onlyTool off`). TOOL-CALL MODE is the
 * explicit opt-in (`/polyrepl onlyTool on`). This supersedes the 2026-10-24 instruction
 * ("TOOL-CALL MODE IS THE DEFAULT"), which is itself superseded by the 2026-11-03 profile.
 * The reader fails CLOSED to OFF so a corrupt file can never silently ENABLE the mode.
 */
export function recallOnlyTool(projectRoot?: string): boolean {
  const root = projectRoot ?? sessionRoot ?? process.cwd();
  try {
    const target = statePath(root);
    if (!fs.existsSync(target)) return false;
    const data = JSON.parse(fs.readFileSync(target, "utf8")) as Record<string, unknown>;
    return data[ONLY_TOOL_KEY] === true;
  } catch (e) {
    console.warn("polyrepl: failed to read onlyTool active state", e);
    return false;
  }
}

/**
 * RF-ONLYTOOL-ANY-02 (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P2): was the flag EXPLICITLY
 * set to `true` (present `=== true`), as opposed to the default-on read above?
 *
 * The family auto-activation guard keys off this strict form: with the default-on
 * semantics of RF-1100, treating an ABSENT flag as "explicit" would silently flip
 * the RF-12 shipped baseline (builtins off) to on for every fresh install. Only a
 * deliberate `/polyrepl onlyTool on` opts the session into target activation.
 */
export function recallOnlyToolExplicitTrue(projectRoot?: string): boolean {
  const root = projectRoot ?? sessionRoot ?? process.cwd();
  try {
    const target = statePath(root);
    if (!fs.existsSync(target)) return false;
    const data = JSON.parse(fs.readFileSync(target, "utf8")) as Record<string, unknown>;
    return data[ONLY_TOOL_KEY] === true;
  } catch {
    return false;
  }
}
