// tests/unit/orchestrator.test.ts — TDD tests for the subtask orchestrator.
//
// RF-162: orchestrator dispatches up to 2 subagents concurrently; main agent
//         always runs trunk; queue for >3 tasks.
// RF-163: shared AGENT_STATE access for subagents (Memento via canonical JSON).
// RF-165: subagent output summarized briefly for user visibility (not raw).
// RNF-26: subagent turn latency budget (<30s for each subagent).
// RNF-28: deterministic ordering preserved by dispatch.

import { describe, expect, it } from "vitest";
import {
  dispatchSubtasks,
  type SubagentRunner,
  type SubagentResult,
} from "../../src/rlm/orchestrator.js";
import type { Subtask } from "../../src/repl/subtasks.js";

/**
 * Test-only runner with extra instrumentation fields (opts / startedAt /
 * finishedAt) for assertion. Cast as SubagentRunner at the boundary.
 */
interface InstrumentedRunner {
  opts?: { delayMs?: number; failFast?: boolean };
  startedAt: number[];
  finishedAt: number[];
  runSubagent(sub: Subtask, sharedStatePath: string): Promise<SubagentResult>;
}

function makeRunner(
  byTitle: Record<
    string,
    SubagentResult | Error | ((sub: Subtask) => Promise<SubagentResult>)
  >,
  opts?: { delayMs?: number; failFast?: boolean },
): InstrumentedRunner {
  const startedAt: number[] = [];
  const finishedAt: number[] = [];
  const runner: InstrumentedRunner = {
    opts,
    startedAt,
    finishedAt,
    async runSubagent(
      sub: Subtask,
      _sharedStatePath: string,
    ): Promise<SubagentResult> {
      startedAt.push(Date.now());
      const handler = byTitle[sub.title];
      if (handler instanceof Error) throw handler;
      if (opts?.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      let result: SubagentResult;
      if (typeof handler === "function") {
        result = await handler(sub);
      } else {
        result = handler ?? { summary: `done:${sub.title}` };
      }
      finishedAt.push(Date.now());
      return result;
    },
  };
  return runner;
}

const trunk: Subtask = { title: "main", kind: "trunk", mode: "parallel" };
const branchA: Subtask = { title: "branchA", kind: "branch", mode: "parallel" };
const branchB: Subtask = { title: "branchB", kind: "branch", mode: "parallel" };
const indiv: Subtask = { title: "indiv1", kind: "individual", mode: "parallel" };

describe("dispatchSubtasks — routing (RF-162)", () => {
  it("RF-162: trunk is NEVER routed to a subagent — main agent always runs it", async () => {
    let subagentCalls = 0;
    const runner = makeRunner({
      branchA: async () => ({ summary: "b-a" }),
    });
    runner.runSubagent = async () => {
      subagentCalls++;
      return { summary: "should-not-run-trunk" };
    };
    const result = await dispatchSubtasks(
      [trunk, branchA],
      "/tmp/agent_state.json",
      runner as SubagentRunner,
    );
    expect(subagentCalls).toBe(1);
    expect(result.mainAgentTasks.map((s) => s.title)).toEqual(["main"]);
    expect(result.subagentResults.map((r) => r.subtask.title)).toEqual(["branchA"]);
  });

  it("RF-162: dispatches up to 2 non-trunk tasks concurrently (parallel mode)", async () => {
    const runner = makeRunner({
      branchA: async () => ({ summary: "b-a" }),
      branchB: async () => ({ summary: "b-b" }),
    });
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/agent_state.json",
      runner as SubagentRunner,
      { maxConcurrent: 2 },
    );
    expect(result.subagentResults).toHaveLength(2);
    expect(result.subagentResults.map((r) => r.subtask.title).sort()).toEqual(
      ["branchA", "branchB"],
    );
    expect(runner.startedAt.length).toBe(2);
  });

  it("RF-162: >3 tasks → first 3 executed (1 trunk + 2 subagents), rest QUEUED", async () => {
    const extras: Subtask[] = [
      { title: "extra1", kind: "individual", mode: "parallel" },
      { title: "extra2", kind: "individual", mode: "parallel" },
    ];
    const runner = makeRunner({
      branchA: async () => ({ summary: "b-a" }),
      branchB: async () => ({ summary: "b-b" }),
      indiv: async () => ({ summary: "i-1" }),
      extra1: async () => ({ summary: "x-1" }),
      extra2: async () => ({ summary: "x-2" }),
    });
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB, indiv, ...extras],
      "/tmp/agent_state.json",
      runner as SubagentRunner,
    );
    const queuedTitles = result.queued.map((s) => s.title);
    expect(queuedTitles).toContain("indiv1");
    expect(queuedTitles).toContain("extra1");
    expect(queuedTitles).toContain("extra2");
    expect(result.subagentResults.length).toBe(2);
    expect(result.mainAgentTasks.length).toBe(1);
  });

  it("RF-162: maxConcurrent=2 enforced (no more than 2 in-flight at once for parallel tasks)", async () => {
    let active = 0;
    let maxActive = 0;
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        active++;
        if (active > maxActive) maxActive = active;
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return { summary: `done:${sub.title}` };
      },
    };
    const tasks: Subtask[] = [
      trunk,
      { title: "b1", kind: "branch", mode: "parallel" },
      { title: "b2", kind: "branch", mode: "parallel" },
      { title: "b3", kind: "branch", mode: "parallel" },
      { title: "b4", kind: "branch", mode: "parallel" },
    ];
    const result = await dispatchSubtasks(tasks, "/tmp/agent_state.json", runner, {
      maxConcurrent: 2,
    });
    expect(maxActive).toBeLessThanOrEqual(2);
    expect(result.subagentResults.length).toBe(2);
    expect(result.queued.length).toBe(2);
  });

  it("RF-162: empty input → no subagent calls, empty results", async () => {
    let calls = 0;
    const runner: SubagentRunner = {
      async runSubagent() {
        calls++;
        return { summary: "x" };
      },
    };
    const result = await dispatchSubtasks([], "/tmp/agent_state.json", runner);
    expect(calls).toBe(0);
    expect(result.subagentResults).toEqual([]);
    expect(result.mainAgentTasks).toEqual([]);
    expect(result.queued).toEqual([]);
  });
});

describe("dispatchSubtasks — sequential mode (RF-162)", () => {
  it("RF-162: sequential tasks do NOT run in parallel — each waits for the prior", async () => {
    const order: string[] = [];
    const startedAt: Record<string, number> = {};
    const finishedAt: Record<string, number> = {};
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        startedAt[sub.title] = Date.now();
        order.push(`start:${sub.title}`);
        await new Promise((r) => setTimeout(r, 25));
        finishedAt[sub.title] = Date.now();
        order.push(`end:${sub.title}`);
        return { summary: `done:${sub.title}` };
      },
    };
    const tasks: Subtask[] = [
      trunk,
      { title: "s1", kind: "branch", mode: "sequential" },
      { title: "s2", kind: "branch", mode: "sequential" },
      { title: "s3", kind: "branch", mode: "sequential" },
    ];
    const result = await dispatchSubtasks(tasks, "/tmp/agent_state.json", runner, {
      maxConcurrent: 4,
    });
    expect(order).toEqual([
      "start:s1", "end:s1",
      "start:s2", "end:s2",
      "start:s3", "end:s3",
    ]);
    expect(startedAt["s2"]!).toBeGreaterThanOrEqual(finishedAt["s1"]!);
    expect(startedAt["s3"]!).toBeGreaterThanOrEqual(finishedAt["s2"]!);
    // ALL sequential tasks chain (sequential mode is unbounded — never queues);
    // all 3 sequentials ran, none queued. Parallel-mode overflow is the only
    // path to `queued` (RF-162).
    expect(result.subagentResults.length).toBe(3);
    expect(result.queued.length).toBe(0);
  });

  it("RF-162: parallel tasks CAN overlap each other within the same dispatch", async () => {
    const order: string[] = [];
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        order.push(`start:${sub.title}`);
        await new Promise((r) => setTimeout(r, 30));
        order.push(`end:${sub.title}`);
        return { summary: `done:${sub.title}` };
      },
    };
    const tasks: Subtask[] = [
      trunk,
      { title: "p1", kind: "branch", mode: "parallel" },
      { title: "p2", kind: "branch", mode: "parallel" },
    ];
    await dispatchSubtasks(tasks, "/tmp/agent_state.json", runner, { maxConcurrent: 2 });
    const p1Start = order.indexOf("start:p1");
    const p2End = order.indexOf("end:p2");
    expect(p2End).toBeGreaterThan(p1Start);
  });
});

describe("dispatchSubtasks — shared AGENT_STATE (RF-163)", () => {
  it("RF-163: every subagent receives the shared AGENT_STATE path", async () => {
    const observedPaths: string[] = [];
    const runner: SubagentRunner = {
      async runSubagent(_sub, sharedStatePath) {
        observedPaths.push(sharedStatePath);
        return { summary: "ok" };
      },
    };
    await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/shared_agent_state.json",
      runner,
    );
    expect(observedPaths).toEqual(["/tmp/shared_agent_state.json", "/tmp/shared_agent_state.json"]);
  });
});

describe("dispatchSubtasks — output summary (RF-165)", () => {
  it("RF-165: subagentResults carry the summary text from each subagent", async () => {
    const runner = makeRunner({
      branchA: async () => ({ summary: "computed totals: 42" }),
      branchB: async () => ({ summary: "wrote report file" }),
    });
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/s.json",
      runner as SubagentRunner,
    );
    const summaries = result.subagentResults.map((r) => r.result.summary).sort();
    expect(summaries).toEqual(["computed totals: 42", "wrote report file"]);
  });

  it("RF-165: results preserve dispatch order (not LLM completion order)", async () => {
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        const delay = sub.title === "branchA" ? 60 : 5;
        await new Promise((r) => setTimeout(r, delay));
        return { summary: `done:${sub.title}` };
      },
    };
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/s.json",
      runner,
    );
    expect(result.subagentResults.map((r) => r.subtask.title)).toEqual(["branchA", "branchB"]);
  });
});

describe("dispatchSubtasks — failure containment (RNF-27)", () => {
  it("RNF-27: a failing subagent does NOT break the dispatch — other tasks still run", async () => {
    const runner = makeRunner({
      branchA: new Error("crashed-772"),
      branchB: async () => ({ summary: "fine" }),
    });
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/s.json",
      runner as SubagentRunner,
    );
    expect(result.subagentResults).toHaveLength(2);
    const errResult = result.subagentResults.find((r) => r.subtask.title === "branchA");
    expect(errResult?.result.error).toBe("crashed-772");
    const okResult = result.subagentResults.find((r) => r.subtask.title === "branchB");
    expect(okResult?.result.summary).toBe("fine");
  });

  it("RNF-27: dispatch NEVER throws — even when every subagent fails", async () => {
    const runner = makeRunner({
      branchA: new Error("e1"),
      branchB: new Error("e2"),
    });
    await expect(
      dispatchSubtasks([trunk, branchA, branchB], "/tmp/s.json", runner as SubagentRunner),
    ).resolves.toBeDefined();
  });
});

describe("dispatchSubtasks — latency budget (RNF-26)", () => {
  it("RNF-26: per-subagent timeout aborts slow subagents without breaking the dispatch", async () => {
    const runner: SubagentRunner = {
      async runSubagent(sub) {
        if (sub.title === "branchA") {
          await new Promise((r) => setTimeout(r, 500));
        } else {
          await new Promise((r) => setTimeout(r, 5));
        }
        return { summary: `done:${sub.title}` };
      },
    };
    const t0 = Date.now();
    const result = await dispatchSubtasks(
      [trunk, branchA, branchB],
      "/tmp/s.json",
      runner,
      { perSubagentTimeoutMs: 50 },
    );
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(300);
    const slow = result.subagentResults.find((r) => r.subtask.title === "branchA");
    expect(slow?.result.error).toMatch(/timed out|timeout/i);
  });
});

describe("dispatchSubtasks — return shape", () => {
  it("returns { mainAgentTasks, subagentResults, queued } with stable types", async () => {
    const runner = makeRunner({
      branchA: async () => ({ summary: "ok" }),
    });
    const result: Awaited<ReturnType<typeof dispatchSubtasks>> = await dispatchSubtasks(
      [trunk, branchA],
      "/tmp/s.json",
      runner as SubagentRunner,
    );
    expect(Array.isArray(result.mainAgentTasks)).toBe(true);
    expect(Array.isArray(result.subagentResults)).toBe(true);
    expect(Array.isArray(result.queued)).toBe(true);
  });
});
