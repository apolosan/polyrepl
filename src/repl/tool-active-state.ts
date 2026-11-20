// src/repl/tool-active-state.ts
// RF-GOAL-OFF-01..05: dependency-free seam for RF-189's user intent flag.
// Extracted from src/tools/polyrepl.ts so the GOAL guard can read the SAME
// `recallToolActive` evaluation without importing the heavy tool module.
import * as fs from "node:fs";
import * as path from "node:path";
import { writeStatePatch } from "./state-file.js";

/** RF-189: persisted "is the polyrepl tool currently active?" flag. */
export const TOOL_ACTIVE_KEY = "__polyrepl_tool_active__";

/** RF-189: persist the tool active flag, preserving sibling state keys. */
export function rememberToolActive(active: boolean, projectRoot?: string): void {
  writeStatePatch(projectRoot, { [TOOL_ACTIVE_KEY]: active }, `tool active state "${active}"`);
}

/**
 * RF-189: read the flag. Absent file, unreadable file and absent key all mean
 * ACTIVE — an explicit `false` is the only off signal, including for the L3
 * lockout guard, which must not mutate user intent.
 */
export function recallToolActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    if (!fs.existsSync(p)) return true;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[TOOL_ACTIVE_KEY] !== false;
  } catch (e) {
    console.warn("polyrepl: failed to read tool active state", e);
    return true;
  }
}

// RF-GOAL-OFF-01..05 kill switch (lives here to keep the extension's static graph small, RF-WASM-01).

export const GOAL_OFF_NOTICE = "polyrepl is off — GOAL processing skipped";

/** True only when the user has not explicitly deactivated the polyrepl tool. */
export function isPolyreplActive(projectRoot?: string): boolean {
  // RF-GOAL-OFF-06: the env root keeps tests from reading the developer's live state.
  return recallToolActive(projectRoot ?? process.env.POLYREPL_STATE_ROOT);
}
