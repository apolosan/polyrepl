// tests/unit/subtasks-turn-cap.test.ts
//
// RF-167: a polyrepl invocation decomposes into AT MOST 3 subtasks
// (1 trunk + up to 2 non-trunk). With the decomposition sub-LLM that is
// 3 RLM calls per turn (decomposer + 2 subagents), so the polyrepl call
// never invokes more than 4 LLMs in total (3 sub-LLMs + the main agent).
//
// Traceability: every `it` names the RF clause it protects.

import { describe, expect, it } from "vitest";
import { SUBTASK_MAX_COUNT, buildSubtasksPrompt, generateSubtasks } from "../../src/repl/subtasks.js";
import { dispatchSubtasks, type SubagentRunner } from "../../src/rlm/orchestrator.js";

const SIX_TASKS = JSON.stringify([
  { title: "main work", kind: "trunk", mode: "parallel" },
  { title: "branch a", kind: "branch", mode: "parallel" },
  { title: "branch b", kind: "branch", mode: "sequential" },
  { title: "individual a", kind: "individual", mode: "parallel" },
  { title: "individual b", kind: "individual", mode: "sequential" },
  { title: "individual c", kind: "individual", mode: "parallel" },
]);

describe("RF-167: hard cap of 3 subtasks per polyrepl invocation", () => {
  it("RF-167: the exported cap is exactly 3", () => {
    expect(SUBTASK_MAX_COUNT).toBe(3);
  });

  it("RF-167: a six-task sub-LLM response is truncated to three, trunk first", async () => {
    const result = await generateSubtasks(
      { input: "print('x')", language: "python" },
      async () => SIX_TASKS,
    );
    expect(result.llmUsed).toBe(true);
    expect(result.state.subtasks).toHaveLength(3);
    expect(result.state.subtasks[0]).toMatchObject({ title: "main work", kind: "trunk" });
    expect(result.state.subtasks.filter((s) => s.kind === "trunk")).toHaveLength(1);
  });

  it("RF-167: a trunk declared after position 3 still survives the cap", async () => {
    const late = JSON.stringify([
      { title: "b1", kind: "branch", mode: "parallel" },
      { title: "b2", kind: "branch", mode: "parallel" },
      { title: "b3", kind: "branch", mode: "parallel" },
      { title: "b4", kind: "branch", mode: "parallel" },
      { title: "the trunk", kind: "trunk", mode: "parallel" },
    ]);
    const result = await generateSubtasks({ input: "x = 1", language: "lua" }, async () => late);
    expect(result.state.subtasks).toHaveLength(3);
    expect(result.state.subtasks[0]).toMatchObject({ title: "the trunk", kind: "trunk" });
  });

  it("RF-167: the dispatch executes 1 trunk on the main agent + at most 2 subagents", async () => {
    const result = await generateSubtasks({ input: "x", language: "js" }, async () => SIX_TASKS);
    const seen: string[] = [];
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        seen.push(sub.title);
        return { summary: sub.title, completedAt: new Date(0).toISOString() };
      },
    };

    const dispatch = await dispatchSubtasks(result.state.subtasks, "/state.json", runner);
    expect(dispatch.mainAgentTasks).toHaveLength(1);
    expect(dispatch.mainAgentTasks[0]?.kind).toBe("trunk");
    expect(dispatch.subagentResults).toHaveLength(2);
    expect(dispatch.queued).toHaveLength(0);
    expect(seen).toHaveLength(2);
  });

  it("RF-167: the prompt states the hard cap so the sub-LLM does not over-plan", () => {
    const prompt = buildSubtasksPrompt("x", "lua");
    expect(prompt).toContain(`At most ${SUBTASK_MAX_COUNT} subtasks`);
    expect(prompt).not.toContain("At most 16");
  });
});

describe("RF-167: the prompt covers every polyrepl language", () => {
  it("RF-167: each backend gets its own script label and fence", () => {
    const cases: Array<["lua" | "python" | "js" | "julia" | "lisp" | "shell", string, string]> = [
      ["lua", "Lua script", "```lua"],
      ["python", "Python script", "```python"],
      ["js", "JavaScript script", "```js"],
      ["julia", "Julia script", "```julia"],
      ["lisp", "Common Lisp script", "```lisp"],
      ["shell", "POSIX shell script", "```bash"],
    ];
    for (const [language, label, fence] of cases) {
      const prompt = buildSubtasksPrompt("echo hi", language);
      expect(prompt, language).toContain(label);
      expect(prompt, language).toContain(fence);
    }
  });
});
