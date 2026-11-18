// src/repl/goal-store.ts
// RF-3219..RF-3224 — shared-state seam for the GOAL command and lifecycle.
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { clearGoalPatch, goalPatch, parseGoalState, type GoalState } from "./goal-state.js";
import { readStateFile, writeStatePatch } from "./state-file.js";

export type GoalCommand =
  | { kind: "goal"; state: "status" }
  | { kind: "goal"; state: "clear" }
  | { kind: "goal"; state: "set"; text: string }
  | { kind: "goal"; state: "invalid" }
  | { kind: "none" };

export function parseGoalCommand(raw: string | undefined): GoalCommand {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "goal") return { kind: "none" };
  if (tokens.length === 1) return { kind: "goal", state: "status" };
  const verb = tokens[1]!.toLowerCase();
  if (tokens.length === 2) {
    if (verb === "status") return { kind: "goal", state: "status" };
    if (verb === "clear") return { kind: "goal", state: "clear" };
    return { kind: "goal", state: "invalid" };
  }
  const text = tokens.slice(verb === "set" ? 2 : 1).join(" ");
  return { kind: "goal", state: "set", text };
}

export function recallGoal(projectRoot?: string): GoalState | null {
  return parseGoalState(readStateFile(projectRoot).state);
}

export function rememberGoal(goal: GoalState, projectRoot?: string): void {
  writeStatePatch(projectRoot, goalPatch(goal), "GOAL active state");
}

export function clearGoal(projectRoot?: string): void {
  writeStatePatch(projectRoot, clearGoalPatch(), "GOAL clear");
}

export function appendGoalEvent(
  projectRoot: string | undefined,
  event: "goal_set" | "goal_inferred" | "goal_completed" | "goal_cleared" | "goal_degraded" | "goal_noncompliant" | "goal_rolled_back",
  sensitiveText: string,
  meta: Record<string, unknown> = {},
): void {
  const root = projectRoot ?? process.cwd();
  const dir = path.join(root, ".agent");
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    event,
    prompt_hash: createHash("sha256").update(sensitiveText).digest("hex").slice(0, 16),
    ...meta,
  });
  fs.appendFileSync(path.join(dir, "events.log"), line + "\n", "utf8");
}
