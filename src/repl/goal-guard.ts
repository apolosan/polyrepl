// src/repl/goal-guard.ts
// RF-GOAL-OFF-01..05: ONE kill switch for every GOAL sub-LLM path and write.
//
// Pattern record (design-patterns MCP 2026-11-20): Feature Flag / kill switch —
// one evaluator of the persisted RF-189 user intent. Callers at each GOAL entry
// point only ask this function; no caller reads the flag itself. Alternatives:
// circuit breaker (trips on failures, not user intent) and scattered per-caller
// checks (duplicated, misses a path) were rejected.
import { recallToolActive } from "./tool-active-state.js";

export const GOAL_OFF_NOTICE = "polyrepl is off — GOAL processing skipped";

/** True only when the user has not explicitly deactivated the polyrepl tool. */
export function isPolyreplActive(projectRoot?: string): boolean {
  return recallToolActive(projectRoot);
}
