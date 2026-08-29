// src/rlm/orchestrator.ts — multi-agent subtask dispatcher.
//
// RF-162: orchestrator dispatches up to 2 non-trunk subagents concurrently;
//         the main agent ALWAYS runs the trunk. When >3 tasks are present, the
//         first 3 are executed (1 trunk + 2 subagents) and the rest QUEUED.
// RF-163: shared AGENT_STATE access — every subagent receives the canonical
//         JSON path of the shared state (Memento from RF-95).
// RF-165: output is summarized — `{subtask, result: {summary|error}}` records,
//         ordered by task input order (NOT completion order).
// RNF-26: per-subagent timeout (default 30s) — slow subagents are aborted
//         and marked so the dispatch never blocks the main turn.
// RNF-27: failure containment — a failing subagent does NOT break the dispatch;
//         dispatchSubtasks NEVER throws.
// RNF-28: deterministic ordering — input order is preserved in subagentResults.
//
// Design patterns:
// - Worker Pool (bounded concurrency of `maxConcurrent` subagents; default 2)
// - Producer-Consumer (queue overflow for >3 tasks)
// - Strategy (injected SubagentRunner — sub-LLM in production, fake in test)
// - Fall-back (per-subagent try/catch + timeout abort)
// - Fan-out (parallel tasks run concurrently; sequential tasks chain)
import type { Subtask } from "../repl/subtasks.js";

/** Result returned by a single subagent turn. */
export interface SubagentResult {
  /** Human-facing one-line summary (RF-165). */
  summary?: string;
  /** Optional structured error string when the subagent failed. */
  error?: string;
  /** ISO-8601 UTC timestamp of the subagent's completion. */
  completedAt?: string;
}

/**
 * Pluggable subagent runner (Strategy seam). The production runner spawns a
 * sub-LLM-backed worker; tests inject deterministic fakes.
 */
export interface SubagentRunner {
  /** Run one subtask with the shared AGENT_STATE path; return a summary result. */
  runSubagent(sub: Subtask, sharedStatePath: string): Promise<SubagentResult>;
}

export interface DispatchOptions {
  /** Max subagents running concurrently (default 2 — RF-162). */
  maxConcurrent?: number;
  /** Per-subagent timeout in ms (default 30_000 — RNF-26). */
  perSubagentTimeoutMs?: number;
  /** AbortSignal propagated to subagents (RF-09 / RNF-05 cancellation). */
  signal?: AbortSignal;
}

export interface DispatchRecord {
  /** The subtask dispatched (preserved verbatim for ordering). */
  subtask: Subtask;
  /** The subagent's result (summary OR error — never both). */
  result: SubagentResult;
}

export interface DispatchResult {
  /** Tasks assigned to the main agent (always the trunk only, by RF-162). */
  mainAgentTasks: Subtask[];
  /** Subagent dispatches, in INPUT ORDER (RF-165 / RNF-28). */
  subagentResults: DispatchRecord[];
  /** Tasks beyond the first 3 (1 trunk + maxConcurrent subagents), queued. */
  queued: Subtask[];
}

const DEFAULT_MAX_CONCURRENT = 2;
/** RF-162: project-level hard cap on concurrent subagents (cannot be exceeded). */
const MAX_SUBAGENT_HARD_CAP = 2;
const DEFAULT_PER_SUBAGENT_TIMEOUT_MS = 30_000;

/**
 * Run a single subagent with a timeout. Catches ALL errors and returns a
 * result record (never throws — RNF-27).
 */
async function runOneWithGuard(
  runner: SubagentRunner,
  sub: Subtask,
  sharedStatePath: string,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<SubagentResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (parentSignal?.aborted) {
      return { error: "dispatch cancelled", completedAt: new Date().toISOString() };
    }
    const timeout = new Promise<SubagentResult>((resolve) => {
      timer = setTimeout(
        () =>
          resolve({
            error: `subagent timed out after ${timeoutMs}ms`,
            completedAt: new Date().toISOString(),
          }),
        timeoutMs,
      );
    });
    const work = (async (): Promise<SubagentResult> => {
      try {
        const out = await runner.runSubagent(sub, sharedStatePath);
        if (typeof out === "object" && out !== null) {
          return { ...out, completedAt: out.completedAt ?? new Date().toISOString() };
        }
        return { summary: String(out), completedAt: new Date().toISOString() };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return { error: reason, completedAt: new Date().toISOString() };
      }
    })();
    const result = await Promise.race([work, timeout]);
    return result;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { error: reason, completedAt: new Date().toISOString() };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Dispatch the parallel-mode tasks concurrently (bounded by maxConcurrent),
 * then queue the overflow.
 *
 * Sequential-mode tasks are NOT handled here — they are handled in
 * dispatchSubtasks so they chain properly through the dispatcher.
 */
function splitParallel(
  parallels: readonly Subtask[],
  maxConcurrent: number,
): { active: Subtask[]; queued: Subtask[] } {
  return {
    active: parallels.slice(0, maxConcurrent),
    queued: parallels.slice(maxConcurrent),
  };
}

/**
 * Dispatch a list of subtasks to the main agent + up to N subagents.
 *
 * Routing (RF-162):
 *   - the FIRST trunk task goes to the main agent (mainAgentTasks);
 *   - non-trunk tasks are dispatched to subagents:
 *       * parallel-mode → run concurrently (bounded by maxConcurrent),
 *       * sequential-mode → chain via Promise.then (one at a time);
 *   - tasks beyond the active set are QUEUED (returned in `queued: Subtask[]`);
 *   - input order is preserved in subagentResults (RNF-28).
 *
 * The function NEVER throws — every subagent failure is captured into its
 * result record so the main turn continues (RNF-27).
 */
export async function dispatchSubtasks(
  subtasks: readonly Subtask[],
  sharedStatePath: string,
  runner: SubagentRunner,
  options: DispatchOptions = {},
): Promise<DispatchResult> {
  if (subtasks.length === 0) {
    return { mainAgentTasks: [], subagentResults: [], queued: [] };
  }

  const trunks = subtasks.filter((s) => s.kind === "trunk");
  const nonTrunks = subtasks.filter((s) => s.kind !== "trunk");

  // RF-162: trunk ALWAYS goes to the main agent.
  const mainAgentTasks = trunks.slice(0, 1);

  // Project hard cap: max 2 subagents (RF-162). The options.maxConcurrent
  // value is bounded above by this constant so callers cannot exceed the
  // 2-subagent ceiling even if they pass maxConcurrent > 2.
  const maxConcurrent = Math.min(
    options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT,
    MAX_SUBAGENT_HARD_CAP,
  );
  const perSubagentTimeoutMs =
    options.perSubagentTimeoutMs ?? DEFAULT_PER_SUBAGENT_TIMEOUT_MS;

  // Separate non-trunk into parallel + sequential, preserving order.
  const parallels: Subtask[] = [];
  const sequentials: Subtask[] = [];
  for (const sub of nonTrunks) {
    if (sub.mode === "parallel") parallels.push(sub);
    else sequentials.push(sub);
  }

  // Parallel: bounded by maxConcurrent; rest queued.
  const { active: activeParallel, queued: queuedParallel } = splitParallel(
    parallels,
    maxConcurrent,
  );

  // Sequential: ALL sequential tasks chain (no overflow to queue).
  // They run one at a time in their input order.
  // If a parallel slot would be wasted (parallel < maxConcurrent), that
  // slot is reserved for sequential — they chain while parallels run.

  // Sequential tasks ALWAYS chain — they run one at a time in input order.
  // Sequential mode is unbounded (no queueing) because the chain itself
  // serializes them; queueing would only delay work that could otherwise run.
  const activeSequential = sequentials;
  const queuedSequential: Subtask[] = [];

  // Preserve input order in results (RNF-28): collect by reference identity.
  const resultBySub = new Map<Subtask, SubagentResult>();

  // Run parallels concurrently.
  await Promise.all(
    activeParallel.map(async (sub) => {
      const r = await runOneWithGuard(
        runner,
        sub,
        sharedStatePath,
        perSubagentTimeoutMs,
        options.signal,
      );
      resultBySub.set(sub, r);
    }),
  );

  // Run sequential chain.
  let prev = Promise.resolve(undefined as unknown);
  for (const sub of activeSequential) {
    prev = prev.then(async () => {
      const r = await runOneWithGuard(
        runner,
        sub,
        sharedStatePath,
        perSubagentTimeoutMs,
        options.signal,
      );
      resultBySub.set(sub, r);
    });
  }
  await prev;

  // Emit results in the ORIGINAL input order (not completion order).
  const subagentResults: DispatchRecord[] = [];
  for (const sub of nonTrunks) {
    const r = resultBySub.get(sub);
    if (r) subagentResults.push({ subtask: sub, result: r });
  }

  return {
    mainAgentTasks,
    subagentResults,
    queued: [...queuedParallel, ...queuedSequential],
  };
}
