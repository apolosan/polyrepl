/**
 * RF-630/633/634/636 + RNF-631: the `/polyrepl learning on|off` toggle.
 *
 * The unsupervised learner is OFF by default (RF-636, AMENDED 2026-09-19 by explicit user
 * instruction: `/polyrepl learning off` is the shipped default) and the user may opt in at any
 * moment with `/polyrepl learning on`.
 * The choice is persisted in `.agent/polyrepl-state.json` — the SAME file that holds the language
 * hint (RF-184) and the polyrepl tool-active flag (RF-189) — and every write merges, so toggling
 * never clobbers the other keys (RF-634).
 *
 * There is deliberately NO in-memory cache: the file is the single source of truth, which is what
 * makes the toggle take effect on the VERY NEXT polyrepl invocation, in this process and in any
 * other (RF-631/RNF-631). A read failure fails CLOSED to the documented default (OFF) so a corrupted
 * state file can never silently ENABLE the learner (RF-636 amended).
 */
import * as fs from "node:fs";
import * as path from "node:path";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const LEARNING_ACTIVE_KEY = "__polyrepl_learning_active__";
/** State file shared by the language hint, the tool-active flag and this one. */
export const LEARNING_STATE_FILE = "polyrepl-state.json";

export type LearningToggle =
  | { kind: "learning"; state: "on" | "off" | "status" | "invalid" }
  | { kind: "none" };

/**
 * Pure router for the `learning` subdomain: `on`, `off`, bare (=status) and everything else that
 * starts with `learning` is reported as invalid — never silently toggled. Any other subdomain
 * (lua/python/builtin/extension/caps/learn/…) returns `none` so the existing paths are untouched.
 */
export function parseLearningToggle(raw: string | undefined): LearningToggle {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "learning") return { kind: "none" };
  if (tokens.length === 1) return { kind: "learning", state: "status" };
  if (tokens.length === 2) {
    const verb = tokens[1]!.toLowerCase();
    if (verb === "on") return { kind: "learning", state: "on" };
    if (verb === "off") return { kind: "learning", state: "off" };
  }
  return { kind: "learning", state: "invalid" };
}

/** Persist the flag, preserving every other key. Errors are visible (RF-188 contract). */
export function rememberLearningActive(active: boolean, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, LEARNING_STATE_FILE);
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[LEARNING_ACTIVE_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    console.warn(`polyrepl: failed to persist learning active state "${active}"`, e);
  }
}

/**
 * Read the flag. Defaults to `false` (learner OFF) when the file is missing, unreadable, the key is
 * absent or its value is not the boolean `true` — ENABLING the learner must always be a deliberate
 * act (RF-636, amended 2026-09-19).
 */
export function recallLearningActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", LEARNING_STATE_FILE);
    if (!fs.existsSync(p)) return false;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[LEARNING_ACTIVE_KEY] === true;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow) — and they fail CLOSED to OFF.
    console.warn("polyrepl: failed to read learning active state", e);
    return false;
  }
}
