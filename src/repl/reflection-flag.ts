// src/repl/reflection-flag.ts
//
// RF-NARR-REG (docs/REGRESSION_FIX.md §5.4): the per-project [REFLECTION] switch.
//
// The choice is persisted in `.agent/polyrepl-state.json` — the SAME file that holds the
// language hint, the learner flag and the onlyTool flag. Every writer merges (sibling
// keys are preserved); the reader fails OPEN (the reflection stays ON) so a corrupt or
// unreadable file can never silently SILENCE a core envelope section.
//
// Deliberate asymmetry with the learner flag (RF-636): `learning` fails CLOSED (OFF) so
// enabling the unsupervised learner is always a deliberate act; the reflection is a core
// section of the envelope, so it fails OPEN and keeps the current behaviour.
//
// Pattern: Feature Flag (pure parser + state-file reader/writer + one router branch),
// the same shape as `learning-flag.ts`, `only-tool-flag.ts` and the typesafeai kill switch.
import * as fs from "node:fs";
import * as path from "node:path";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const REFLECTION_ACTIVE_KEY = "__polyrepl_reflection_active__";
/** State file shared with the language hint, the learner flag and the onlyTool flag. */
export const REFLECTION_STATE_FILE = "polyrepl-state.json";

export type ReflectionToggle =
  | { kind: "reflection"; state: "on" | "off" | "status" | "invalid" }
  | { kind: "none" };

/**
 * Pure router for the `reflection` subdomain: `on`, `off`, bare (=status). Anything else
 * that starts with `reflection` is reported as invalid — never silently toggled. Any other
 * subdomain returns `none` so the existing command paths stay untouched.
 */
export function parseReflectionToggle(raw: string | undefined): ReflectionToggle {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "reflection") return { kind: "none" };
  if (tokens.length === 1) return { kind: "reflection", state: "status" };
  if (tokens.length === 2) {
    const verb = tokens[1]!.toLowerCase();
    if (verb === "on") return { kind: "reflection", state: "on" };
    if (verb === "off") return { kind: "reflection", state: "off" };
  }
  return { kind: "reflection", state: "invalid" };
}

/** Persist the flag, preserving every other key. Errors are visible (RF-188 contract). */
export function rememberReflectionActive(active: boolean, projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, REFLECTION_STATE_FILE);
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[REFLECTION_ACTIVE_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    console.warn(`polyrepl: failed to persist reflection active state "${active}"`, e);
  }
}

/**
 * Read the flag. Defaults to `true` (the reflection section is ON) when the file is
 * missing, unreadable, the key is absent or its value is not the boolean `true` — the
 * section is part of the shipped envelope, so a broken state file must not silence it.
 */
export function recallReflectionActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", REFLECTION_STATE_FILE);
    if (!fs.existsSync(p)) return true;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[REFLECTION_ACTIVE_KEY] !== false;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow) — and they fail OPEN so a
    // corrupt state file can never silently SILENCE the reflection section.
    console.warn("polyrepl: failed to read reflection active state", e);
    return true;
  }
}
