// src/repl/unsafe-confirm.ts
//
// RF-SH-020: one-shot explicit user approval for a destructive SHELL turn.
// The consolidated `polyrepl` tool schema is frozen by RF-184 (only `code` and
// `timeout_ms`), so the approval is armed through the command surface
// (`/polyrepl unsafe`) and consumed by the shell backend on the NEXT turn.
// The flag lives in `.agent/polyrepl-state.json` (sibling keys preserved).
import { readStateFile, writeStatePatch } from "./state-file.js";

/** Persisted key in `.agent/polyrepl-state.json`. */
export const SHELL_UNSAFE_CONFIRM_KEY = "__polyrepl_unsafe_confirm__";

/** Arm the one-shot approval for the NEXT shell turn. */
export function rememberUnsafeConfirm(projectRoot?: string): void {
  writeStatePatch(projectRoot, { [SHELL_UNSAFE_CONFIRM_KEY]: true }, "the shell unsafe confirmation");
}

/** Read the armed flag without consuming it. */
export function recallUnsafeConfirm(projectRoot?: string): boolean {
  return readStateFile(projectRoot).state[SHELL_UNSAFE_CONFIRM_KEY] === true;
}

/**
 * Consume the one-shot approval: returns true at most once per arming, then
 * clears the flag (even if the turn later fails — approval is per attempt).
 */
export function consumeUnsafeConfirm(projectRoot?: string): boolean {
  const root = projectRoot ?? process.cwd();
  if (!recallUnsafeConfirm(root)) return false;
  writeStatePatch(root, { [SHELL_UNSAFE_CONFIRM_KEY]: false }, "the shell unsafe confirmation consumption");
  return true;
}
