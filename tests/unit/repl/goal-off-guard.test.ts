// RF-GOAL-OFF-01..RF-GOAL-OFF-05: `/polyrepl off` must stop GOAL processing.
// RED first: every assertion fails against the pre-guard sources.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeStatePatch } from "../../../src/repl/state-file.js";
import { applyToolActivationGuard } from "../../../src/tools/builtin-toggle.js";
import * as inference from "../../../src/repl/goal-inference.js";
import * as runtime from "../../../src/repl/goal-runtime.js";
import * as curator from "../../../src/repl/memory-curator.js";
import * as memoryTurn from "../../../src/repl/memory-turn.js";
import * as hook from "../../../src/repl/goal-hook.js";
import * as goalStore from "../../../src/repl/goal-store.js";

const inferGoal = inference.inferGoal as unknown as (request: string, query?: inference.GoalLlmQuery, root?: string) => Promise<inference.InferenceResult>;
const evaluateCompletion = inference.evaluateCompletion as unknown as (
  objective: string, criteria: string[], evidence: string, query?: inference.GoalLlmQuery, root?: string,
) => Promise<inference.CompletionResult>;
const finalizeGoalTurn = runtime.finalizeGoalTurn as unknown as (
  goal: unknown, evidence: string, deps: runtime.FinalizeDeps & { projectRoot?: string },
) => Promise<{ released: boolean; notice: string }>;
const curateTurn = curator.curateTurn as unknown as (
  input: curator.CuratorInput & { state: Record<string, unknown>; projectRoot?: string }, query?: curator.CuratorQuery,
) => Promise<curator.Curation>;
const answerMemoryQuery = curator.answerMemoryQuery as unknown as (
  question: string, state: Record<string, unknown>, query?: curator.CuratorQuery, root?: string,
) => Promise<curator.MemoryAnswer>;
const applyBeforeAgentStart = hook.applyGoalBeforeAgentStart as unknown as (
  event: { prompt?: string }, deps: hook.GoalHookDeps & { projectRoot?: string },
) => Promise<void>;
const rememberGoal = goalStore.rememberGoal as unknown as (goal: unknown, root: string, key?: string) => void;
const clearGoal = goalStore.clearGoal as unknown as (root: string, key?: string) => void;
const recallGoal = goalStore.recallGoal as unknown as (root: string, key?: string) => unknown | null;

let root = "";
const goal = () => ({
  active: true as const,
  text: "Keep parser green",
  origin: "explicit" as const,
  criteria: ["tests pass"],
  status: "active" as const,
  createdAt: "2026-11-20T00:00:00Z",
  turnId: "t1",
});

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "goal-off-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function setToolActive(active: boolean): void {
  writeStatePatch(root, { __polyrepl_tool_active__: active }, "test tool-active flag");
}

function countingQuery(reply: string) {
  const calls: string[] = [];
  const query = async (prompt: string): Promise<string> => { calls.push(prompt); return reply; };
  return { calls, query };
}

describe("RF-GOAL-OFF-01: zero sub-LLM calls for inference and completion", () => {
  it("RF-GOAL-OFF-01: off skips inference and completion providers", async () => {
    rememberGoal(goal(), root, "agent-a");
    setToolActive(false);
    const infer = countingQuery(JSON.stringify({ objective: "Wrong", criteria: ["x"] }));
    const complete = countingQuery(JSON.stringify({ complete: true, evidence: ["tests pass"] }));
    const inferred = await inferGoal("new request", infer.query, root);
    const verdict = await evaluateCompletion("Keep parser green", ["tests pass"], "tests pass", complete.query, root);
    expect(infer.calls).toHaveLength(0);
    expect(complete.calls).toHaveLength(0);
    expect(inferred.ok).toBe(false);
    expect(verdict.complete).toBe(false);
  });
});

describe("RF-GOAL-OFF-02: off never writes a goal and preserves the persisted one", () => {
  it("RF-GOAL-OFF-02: writes are no-ops until the tool is back on", () => {
    rememberGoal(goal(), root, "agent-a");
    const file = path.join(root, ".agent", "goals", "agent-a.json");
    const before = fs.readFileSync(file, "utf8");
    setToolActive(false);
    rememberGoal({ ...goal(), text: "Overwritten" }, root, "agent-a");
    clearGoal(root, "agent-a");
    goalStore.appendGoalEvent(root, "goal_set", "secret", {});
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(fs.existsSync(path.join(root, ".agent", "events.log"))).toBe(false);
    expect((recallGoal(root, "agent-a") as { text: string } | null)?.text).toBeUndefined();
    setToolActive(true);
    expect((recallGoal(root, "agent-a") as { text: string } | null)?.text).toBe("Keep parser green");
  });
});

describe("RF-GOAL-OFF-03: before_agent_start does not infer or clear with the tool off", () => {
  it("RF-GOAL-OFF-03: the goal hook is inert when polyrepl is inactive", async () => {
    setToolActive(false);
    const buildQuery = vi.fn(() => countingQuery("{}").query);
    const clear = vi.fn();
    const append = vi.fn();
    await applyBeforeAgentStart({ prompt: "new request" }, {
      recall: () => null, remember: vi.fn(), buildQuery, clear, append, projectRoot: root,
    });
    expect(buildQuery).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });
});

describe("RF-GOAL-OFF-04: memory curation and completion bookkeeping stay inert", () => {
  it("RF-GOAL-OFF-04: curators never call the provider and never write memory while off", async () => {
    setToolActive(false);
    const curate = countingQuery(JSON.stringify({ key: "domain_thing_state", summary: "x", recall: [] }));
    const answer = countingQuery(JSON.stringify({ answer: "x", keys: ["domain_thing_state"] }));
    const state: Record<string, unknown> = {
      domain_thing_state: { __memory__: true, summary: "fact", updated_at: "t", turns: 1 },
    };
    const curation = await curateTurn({ goal: "g", script: "s", output: "o", state, projectRoot: root }, curate.query);
    const answered = await answerMemoryQuery("question", state, answer.query, root);
    const applied = await memoryTurn.applyMemoryTurn(root, { goal: "g", script: "s", output: "o" }, curate.query);
    expect(curate.calls).toHaveLength(0);
    expect(answer.calls).toHaveLength(0);
    expect(curation.saved).toBeNull();
    expect(answered.cited).toHaveLength(0);
    expect(applied.saved).toBeNull();
    const result = await finalizeGoalTurn(goal(), "tests pass", {
      query: completeQuery(), clear: vi.fn(), append: vi.fn(), projectRoot: root,
    });
    expect(result.released).toBe(false);
  });

  it("RF-GOAL-OFF-04: completion bookkeeping emits no event and no clear while off", async () => {
    rememberGoal(goal(), root, "agent-a");
    setToolActive(false);
    const clear = vi.fn();
    const append = vi.fn();
    await finalizeGoalTurn(goal(), "tests pass", {
      query: completeQuery(), clear, append, projectRoot: root,
    });
    expect(clear).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  function completeQuery(): inference.GoalLlmQuery {
    return async () => JSON.stringify({ complete: true, evidence: ["tests pass"] });
  }
});

describe("RF-GOAL-OFF-05: lockout guard does not re-enable GOAL", () => {
  it("RF-GOAL-OFF-05: re-adding polyrepl leaves the user intent and goal off", async () => {
    rememberGoal(goal(), root, "agent-a");
    setToolActive(false);
    const active: string[] = [];
    applyToolActivationGuard({
      getActiveTools: () => [...active],
      getAllTools: () => [],
      setActiveTools: (names: string[]) => { active.splice(0, active.length, ...names); },
    } as never, root);
    expect(active).toContain("polyrepl");
    const calls = countingQuery("{}");
    await inferGoal("new request", calls.query, root);
    expect(calls.calls).toHaveLength(0);
    expect(recallGoal(root, "agent-a")).toBeNull();
  });
});
