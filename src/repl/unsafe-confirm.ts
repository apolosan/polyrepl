// src/repl/unsafe-confirm.ts
//
// RF-SH-020: one-shot explicit user approval for a destructive SHELL turn.
// The consolidated `polyrepl` tool schema is frozen by RF-184 (only `code` and
// `timeout_ms`), so the approval is armed through the command surface
// (`/polyrepl unsafe`) and consumed by the shell backend on the NEXT turn.
// The flag lives in `.agent/polyrepl-state.json` (sibling keys preserved).
import * as fs from "node:fs";
import * as path from "node:path";

/** Persisted key in `.agent/polyrepl-state.json`. */
export const SHELL_UNSAFE_CONFIRM_KEY = "__polyrepl_unsafe_confirm__";

function statePathFor(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "polyrepl-state.json");
}

function readState(projectRoot: string): Record<string, unknown> {
  const p = statePathFor(projectRoot);
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch (e) {
    // RF-188: never silently swallow a corrupt state file.
    console.warn("polyrepl: polyrepl-state.json is corrupt; unsafe-confirm starts fresh", e);
    return {};
  }
}

function writeState(projectRoot: string, state: Record<string, unknown>): void {
  const p = statePathFor(projectRoot);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, p);
}

/** Arm the one-shot approval for the NEXT shell turn. */
export function rememberUnsafeConfirm(projectRoot?: string): void {
  try {
    const root = projectRoot ?? process.cwd();
    const state = readState(root);
    state[SHELL_UNSAFE_CONFIRM_KEY] = true;
    writeState(root, state);
  } catch (e) {
    console.warn("polyrepl: failed to arm the shell unsafe confirmation", e);
  }
}

/** Read the armed flag without consuming it. */
export function recallUnsafeConfirm(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    return readState(root)[SHELL_UNSAFE_CONFIRM_KEY] === true;
  } catch (e) {
    console.warn("polyrepl: failed to read the shell unsafe confirmation", e);
    return false;
  }
}

/**
 * Consume the one-shot approval: returns true at most once per arming, then
 * clears the flag (even if the turn later fails — approval is per attempt).
 */
export function consumeUnsafeConfirm(projectRoot?: string): boolean {
  const root = projectRoot ?? process.cwd();
  if (!recallUnsafeConfirm(root)) return false;
  try {
    const state = readState(root);
    state[SHELL_UNSAFE_CONFIRM_KEY] = false;
    writeState(root, state);
  } catch (e) {
    console.warn("polyrepl: failed to consume the shell unsafe confirmation", e);
  }
  return true;
}
