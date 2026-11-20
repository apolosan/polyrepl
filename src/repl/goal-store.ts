// src/repl/goal-store.ts
// RF-3219..RF-3224 + RF-GOAL-KEY-01..RF-GOAL-TTL-07.
// GOAL command grammar, legacy state seam, and per-agent goal repository.
//
// Pattern record (design-patterns MCP 2026-11-20): Repository / Data Mapper for
// per-agent files plus a Transactional Writer (tmp + rename) for each write.
// A namespace inside the shared JSON was rejected: it keeps the read-modify-write
// race between agents. The global goal remains a one-time seed and is never
// rewritten by an agent-scoped operation.
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { isPolyreplActive } from "./tool-active-state.js";
import {
  clearGoalPatch,
  goalAgentFileName,
  goalPatch,
  isGoalExpired,
  isValidAgentKey,
  parseGoalState,
  type GoalState,
} from "./goal-state.js";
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

/** RF-GOAL-KEY-01: pi session id → HC_TERMINAL_ID → pid. Unsafe keys are skipped. */
export function resolveAgentKey(input: {
  sessionId?: unknown;
  terminalId?: unknown;
  pid?: unknown;
} = {}): string | undefined {
  const candidates = [input.sessionId, input.terminalId, input.pid];
  for (const candidate of candidates) {
    if (isValidAgentKey(candidate)) return candidate;
    if (typeof candidate === "number" && Number.isInteger(candidate) && candidate > 0) {
      return String(candidate);
    }
  }
  return undefined;
}

function goalsDir(projectRoot?: string): string {
  return path.join(projectRoot ?? process.cwd(), ".agent", "goals");
}

function agentGoalFile(projectRoot: string | undefined, agentKey: string): string {
  return path.join(goalsDir(projectRoot), goalAgentFileName(agentKey));
}

interface StoredGoal {
  goal: GoalState;
  updatedAt: string;
}

function readAgentGoal(projectRoot: string | undefined, agentKey: string): StoredGoal | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(agentGoalFile(projectRoot, agentKey), "utf8")) as Record<string, unknown>;
    const goal = parseGoalState(parsed.goal as Record<string, unknown> | undefined);
    if (!goal || typeof parsed.updatedAt !== "string") return null;
    return { goal, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

function writeAgentGoal(projectRoot: string | undefined, agentKey: string, goal: GoalState): void {
  const dir = goalsDir(projectRoot);
  fs.mkdirSync(dir, { recursive: true });
  const target = agentGoalFile(projectRoot, agentKey);
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const body = JSON.stringify({ goal: goalPatch(goal), updatedAt: new Date().toISOString() });
  try {
    fs.writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (e) {
    console.warn("polyrepl: failed to persist per-agent GOAL", e);
  }
}

/** RF-GOAL-LEGACY-06: copy the shared goal into this agent's file exactly once. */
function seedFromLegacy(projectRoot: string | undefined, agentKey: string): StoredGoal | null {
  const legacy = parseGoalState(readStateFile(projectRoot).state);
  if (!legacy) return null;
  writeAgentGoal(projectRoot, agentKey, legacy);
  return readAgentGoal(projectRoot, agentKey);
}

export function recallGoal(projectRoot?: string, agentKey?: string): GoalState | null {
  // RF-GOAL-OFF-02: an inactive tool never reads (or seeds) a goal.
  if (!isPolyreplActive(projectRoot)) return null;
  if (!isValidAgentKey(agentKey)) return parseGoalState(readStateFile(projectRoot).state);
  return (readAgentGoal(projectRoot, agentKey) ?? seedFromLegacy(projectRoot, agentKey))?.goal ?? null;
}

export function rememberGoal(goal: GoalState, projectRoot?: string, agentKey?: string): void {
  if (!isPolyreplActive(projectRoot)) return;
  if (isValidAgentKey(agentKey)) {
    writeAgentGoal(projectRoot, agentKey, goal);
    return;
  }
  writeStatePatch(projectRoot, goalPatch(goal), "GOAL active state");
}

export function clearGoal(projectRoot?: string, agentKey?: string): void {
  if (!isPolyreplActive(projectRoot)) return;
  if (isValidAgentKey(agentKey)) {
    try {
      fs.unlinkSync(agentGoalFile(projectRoot, agentKey));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn("polyrepl: failed to clear per-agent GOAL", e);
      }
    }
    return;
  }
  writeStatePatch(projectRoot, clearGoalPatch(), "GOAL clear");
}

/** RF-GOAL-TTL-07: prune expired agent files; called at session open only. */
export function pruneExpiredGoals(
  projectRoot?: string,
  nowMs: number = Date.now(),
  ttlMs?: number,
): number {
  if (!isPolyreplActive(projectRoot)) return 0;
  let removed = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(goalsDir(projectRoot), { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const file = path.join(goalsDir(projectRoot), entry.name);
    const stored = readAgentGoal(projectRoot, entry.name.slice(0, -".json".length));
    if (!isGoalExpired(stored?.updatedAt, nowMs, ttlMs)) continue;
    try {
      fs.unlinkSync(file);
      removed += 1;
    } catch (e) {
      console.warn("polyrepl: failed to prune expired GOAL file", e);
    }
  }
  return removed;
}

export function appendGoalEvent(
  projectRoot: string | undefined,
  event: "goal_set" | "goal_inferred" | "goal_completed" | "goal_cleared" | "goal_degraded" | "goal_noncompliant" | "goal_rolled_back",
  sensitiveText: string,
  meta: Record<string, unknown> = {},
): void {
  if (!isPolyreplActive(projectRoot)) return;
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
