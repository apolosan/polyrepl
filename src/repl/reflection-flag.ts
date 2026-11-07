// src/repl/reflection-flag.ts
//
// RF-NARR-REG (docs/REGRESSION_FIX.md §5.4): the per-project [REFLECTION] switch.
//
// The choice is persisted in `.agent/polyrepl-state.json` — the SAME file that holds the
// language hint, the learner flag and the strict-follow switches. Every writer merges
// through the shared `state-file.ts` seam (sibling keys are preserved); the reader fails
// OPEN (the reflection stays ON) so a corrupt or unreadable file can never silently
// SILENCE a core envelope section.
//
// Deliberate asymmetry with the learner flag (RF-636): `learning` fails CLOSED (OFF) so
// enabling the unsupervised learner is always a deliberate act; the reflection is a core
// section of the envelope, so it fails OPEN and keeps the current behaviour.
//
// Pattern: Feature Flag (pure parser + the shared state-file seam), the same shape as
// `learning-flag.ts`.
import { readStateFile, writeStatePatch } from "./state-file.js";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const REFLECTION_ACTIVE_KEY = "__polyrepl_reflection_active__";
/** State file shared with the language hint, the learner flag and the strict-follow switches. */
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
  writeStatePatch(projectRoot, { [REFLECTION_ACTIVE_KEY]: active }, `reflection active state "${active}"`);
}

/**
 * Read the flag. Defaults to `true` (the reflection section is ON) when the file is
 * missing, unreadable, the key is absent or its value is not the boolean `true` — the
 * section is part of the shipped envelope, so a broken state file must not silence it.
 */
export function recallReflectionActive(projectRoot?: string): boolean {
  const read = readStateFile(projectRoot);
  // Missing, unreadable or corrupt -> ON: the section is part of the shipped envelope, so
  // a broken state file must not silence it (the seam already reported the corruption).
  if (read.status !== "ok") return true;
  return read.state[REFLECTION_ACTIVE_KEY] !== false;
}
