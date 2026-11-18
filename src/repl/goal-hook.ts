// src/repl/goal-hook.ts
// RF-3224 / RNF-3206 — before_agent_start boundary for GOAL inference.
import { inferGoal, type GoalLlmQuery } from "./goal-inference.js";
import { transitionGoal, type GoalState } from "./goal-state.js";

export interface GoalHookDeps {
  recall: () => GoalState | null;
  remember: (goal: GoalState) => void;
  /** Drops a stale goal when a new request could not be turned into one. */
  clear?: () => void;
  append: (event: string, text: string, meta?: Record<string, unknown>) => void;
  buildQuery?: () => GoalLlmQuery | undefined;
  now?: () => string;
  turnId?: () => string;
}

let degradedLogged = false;
function logDegraded(deps: GoalHookDeps, text: string, cause: string): void {
  if (degradedLogged) return;
  degradedLogged = true;
  deps.append("goal_degraded", text, { cause });
}

export async function applyGoalBeforeAgentStart(
  event: { messageType?: string; prompt?: string },
  deps: GoalHookDeps,
): Promise<void> {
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
  const inferred = await inferGoal(event.prompt, query);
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
  degradedLogged = false;
  deps.remember(goal);
  deps.append("goal_inferred", inferred.objective, { criteria: goal.criteria.length, turn_id: goal.turnId });
}
