// src/repl/goal-hook.ts
// RF-3224 / RNF-3206 — before_agent_start boundary for GOAL inference.
import { isPolyreplActive } from "./tool-active-state.js";
import { inferGoal, type GoalLlmQuery } from "./goal-inference.js";
import { transitionGoal, type GoalState } from "./goal-state.js";

export interface GoalHookDeps {
  /** RF-GOAL-OFF-03: root for the single GOAL kill-switch evaluator. */
  projectRoot?: string;
  /** RF-GOAL-KEY-01: scope inference/degradation to one agent. */
  agentKey?: string;
  recall: () => GoalState | null;
  remember: (goal: GoalState) => void;
  /** Drops a stale goal when a new request could not be turned into one. */
  clear?: () => void;
  append: (event: string, text: string, meta?: Record<string, unknown>) => void;
  buildQuery?: () => GoalLlmQuery | undefined;
  now?: () => string;
  turnId?: () => string;
}

// RF-GOAL-ISOLATION-02: degradation notices are per agent, never a module global.
const degradedLogged = new Set<string>();
function scopeKey(deps: GoalHookDeps): string {
  return deps.agentKey ?? "__legacy__";
}
function logDegraded(deps: GoalHookDeps, text: string, cause: string): void {
  const key = scopeKey(deps);
  if (degradedLogged.has(key)) return;
  degradedLogged.add(key);
  deps.append("goal_degraded", text, { cause, agentKey: deps.agentKey });
}

export async function applyGoalBeforeAgentStart(
  event: { messageType?: string; prompt?: string },
  deps: GoalHookDeps,
): Promise<void> {
  // RF-GOAL-OFF-03: with the tool off, skip the entire GOAL path; the persisted
  // objective is neither read, inferred, cleared nor written.
  if (!isPolyreplActive(deps.projectRoot)) return;
  // pi's BeforeAgentStartEvent carries no messageType; only an explicit non-user type is skipped.
  if (event.messageType !== undefined && event.messageType !== "user") return;
  if (typeof event.prompt !== "string" || event.prompt.trim().length === 0) return;
  // Every new (non-steering) request replaces the previous goal: steering never reaches this hook.

  const query = deps.buildQuery?.();
  if (!query) {
    deps.clear?.();
    logDegraded(deps, event.prompt, "sub-LLM unavailable");
    return;
  }
  const inferred = await inferGoal(event.prompt, query, deps.projectRoot);
  if (!inferred.ok) {
    deps.clear?.();
    logDegraded(deps, event.prompt, inferred.notice);
    return;
  }
  const goal = transitionGoal(null, {
    type: "infer",
    text: inferred.objective,
    criteria: inferred.criteria,
    turnId: deps.turnId?.() ?? "",
    at: deps.now?.() ?? new Date().toISOString(),
  });
  if (!goal) return;
  degradedLogged.delete(scopeKey(deps));
  deps.remember(goal);
  deps.append("goal_inferred", inferred.objective, {
    criteria: goal.criteria.length,
    turn_id: goal.turnId,
    agentKey: deps.agentKey,
  });
}
