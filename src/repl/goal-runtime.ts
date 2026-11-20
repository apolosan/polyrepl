// src/repl/goal-runtime.ts
// RF-3222/RF-3223 — model-visible GOAL block and completion release.
import { GOAL_OFF_NOTICE, isPolyreplActive } from "./tool-active-state.js";
import { evaluateCompletion, type GoalLlmQuery } from "./goal-inference.js";
import { goalResultBlock, type GoalState } from "./goal-state.js";

type Content = Array<{ type: "text"; text: string }>;

export function attachGoalToResult(content: Content, goal: GoalState | null, label?: string): Content {
  if (!goal) return content;
  const block = goalResultBlock(goal, label);
  if (!block) return content;
  return content.map((item, i) =>
    i === 0 ? { ...item, text: item.text + String.fromCharCode(10, 10) + block } : item,
  );
}

export interface FinalizeDeps {
  /** RF-GOAL-OFF-04: root used by the single GOAL kill-switch evaluator. */
  projectRoot?: string;
  query?: GoalLlmQuery;
  clear: () => void;
  append: (event: string, text: string, meta?: Record<string, unknown>) => void;
  now?: () => string;
}

export async function finalizeGoalTurn(
  goal: GoalState | null,
  turnEvidence: string,
  deps: FinalizeDeps,
): Promise<{ released: boolean; notice: string }> {
  if (!goal) return { released: false, notice: "" };
  if (!isPolyreplActive(deps.projectRoot)) return { released: false, notice: GOAL_OFF_NOTICE };
  let verdict: Awaited<ReturnType<typeof evaluateCompletion>>;
  try {
    verdict = await evaluateCompletion(goal.text, goal.criteria, turnEvidence, deps.query);
  } catch (err) {
    return { released: false, notice: "completion evaluation failed: " + (err instanceof Error ? err.message : String(err)) };
  }
  const meta = { turn_id: goal.turnId, criteria: goal.criteria.length, at: deps.now?.() ?? new Date().toISOString() };
  try {
    if (verdict.complete) {
      deps.clear();
      deps.append("goal_completed", goal.text, meta);
      return { released: true, notice: "" };
    }
    deps.append("goal_noncompliant", goal.text, { ...meta, reason: verdict.notice });
  } catch (err) {
    return { released: false, notice: "goal bookkeeping failed: " + (err instanceof Error ? err.message : String(err)) };
  }
  return { released: false, notice: verdict.notice };
}
