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
  /**
   * F.1 (Plan Passo 1.2): dispatch strategy discriminator. Default `"default"`
   * preserves the pre-existing behavior; `SPECULATIVE_FANOUT` enables the Jev
   * pre-router branch (requires `preRouter`).
   */
  strategy?: DispatchStrategy;
  /**
   * F.1 (Plan Passo 1.1): speculative fan-out pre-router hook (Strategy seam).
   * Receives the candidate PARALLEL subtasks and returns them ranked — the first
   * `maxConcurrent` are dispatched, the rest stay queued. Injected by the caller
   * so the orchestrator keeps ZERO coupling to the PYREPL kernel / Python side.
   */
  preRouter?: (candidates: readonly Subtask[]) => Promise<readonly Subtask[]>;
  /**
   * F.1 (Plan Passo 1.2): telemetry sink for candidates NOT selected by the
   * pre-router. Called with `reason = "sub_llm_skipped"` for journal.ts.
   * Errors thrown by the sink are swallowed — observability never breaks dispatch.
   */
  onSkipped?: (skipped: readonly Subtask[], reason: string) => void;
  /**
   * F.2 (Plan Passo 1.3/1.4): optional subagent-result reranker (Strategy seam).
   * Receives the subagent summaries and returns the winning index. Injected by
   * the caller (`jevRerank`) so the orchestrator stays free of kernel coupling.
   * A throwing hook is contained (RNF-27) and leaves the payload unranked.
   */
  rerank?: (summaries: readonly string[]) => Promise<RerankDecision>;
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
  /**
   * F.2 (Plan Passo 1.4): result selected for the trunk handoff after the
   * rerank decided a winner. Present ONLY when the optional `rerank` hook ran
   * AND ranked — the flag-off path keeps the shape byte-identical.
   */
  trunkHandoff?: SubagentResult;
  /**
   * F.2 (Plan Passo 1.4): the records that lost the rerank and were archived
   * with `archived_reason = "jev_rerank_lost"`.
   */
  archived?: DispatchRecord[];
}

/** F.2 (Plan §11.2): the rerank decision, as returned by the injected hook. */
export interface RerankDecision {
  /** Index (into `subagentResults`) of the winning record. */
  winnerIndex: number;
  /** Index of the archived record, or -1 when nothing is archived. */
  loserIndex: number;
  /** True only when Jev actually decided the order. */
  reranked: boolean;
}

/**
 * F.1 (Plan Passo 1.1): dispatch strategy discriminator. `"speculative_fanout"`
 * routes the parallel candidates through the Jev pre-router before dispatch.
 */
export type DispatchStrategy = "default" | "speculative_fanout";
/** F.1: canonical value for the speculative fan-out strategy. */
export const SPECULATIVE_FANOUT = "speculative_fanout" as const;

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
/**
 * RF-162/RF-167: deterministic synthetic runner used by every backend when no
 * per-task executor is wired. It NEVER invokes an LLM, so dispatch cannot
 * exceed the turn's LLM budget (RNF-27: honest degradation).
 */
export function createSyntheticSubagentRunner(): SubagentRunner {
  return {
    async runSubagent(sub, _sharedStatePath): Promise<SubagentResult> {
      return {
        summary: `[${sub.kind}/${sub.mode}] ${sub.title}`,
        completedAt: new Date().toISOString(),
      };
    },
  };
}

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

  // ---- F.1 (Plan Passo 1.2): speculative fan-out pre-router --------------------
  // When the caller opts into SPECULATIVE_FANOUT and supplies a `preRouter`, the
  // candidate list is RANKED before dispatch: the first `maxConcurrent` become
  // active, the remainder stay queued and are reported to `onSkipped` as
  // `sub_llm_skipped` (RF-162 keeps the 2-subagent ceiling untouched).
  //
  // Failure containment (RNF-27): a throwing / malformed / empty ranking falls
  // back to the input order — `dispatchSubtasks` still never throws.
  let orderedParallels = parallels;
  if (
    options.strategy === SPECULATIVE_FANOUT &&
    typeof options.preRouter === "function" &&
    parallels.length > maxConcurrent
  ) {
    try {
      const ranked = await options.preRouter(parallels);
      const accepted: Subtask[] = [];
      const seen = new Set<Subtask>();
      // Identity first (in-process routers); `intent` as the fallback key for
      // routers that cross a serialization boundary (a router may reorder or
      // re-materialize candidates, but it can never introduce new ones).
      const byIntent = new Map<string, Subtask>();
      for (const sub of parallels) {
        const key = String((sub as { intent?: unknown }).intent ?? "");
        if (key.length > 0 && !byIntent.has(key)) byIntent.set(key, sub);
      }
      for (const candidate of Array.isArray(ranked) ? ranked : []) {
        const direct = parallels.includes(candidate) ? candidate : undefined;
        const key = String((candidate as { intent?: unknown })?.intent ?? "");
        const resolved = direct ?? (key.length > 0 ? byIntent.get(key) : undefined);
        if (resolved && !seen.has(resolved)) {
          seen.add(resolved);
          accepted.push(resolved);
        }
      }
      if (accepted.length > 0) {
        orderedParallels = [
          ...accepted,
          ...parallels.filter((s) => !seen.has(s)),
        ];
        const selected = new Set(orderedParallels.slice(0, maxConcurrent));
        const skipped = parallels.filter((s) => !selected.has(s));
        if (skipped.length > 0 && typeof options.onSkipped === "function") {
          try {
            options.onSkipped(skipped, "sub_llm_skipped");
          } catch {
            /* telemetry must never break dispatch (RNF-27) */
          }
        }
      }
    } catch {
      orderedParallels = parallels; // fall back to input order
    }
  }

  // Parallel: bounded by maxConcurrent; rest queued.
  const { active: activeParallel, queued: queuedParallel } = splitParallel(
    orderedParallels,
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

  // ---- F.2 (Plan Passo 1.4): optional subagent-result reranking --------------
  // The winner feeds the trunk handoff; the loser is archived as
  // `jev_rerank_lost`. Both records stay in `subagentResults` (RNF-28) so the
  // journal keeps the full picture.
  //
  // Failure containment (RNF-27): a throwing hook, a non-integer index or an
  // out-of-range winner leaves the payload exactly as it was before this branch.
  let trunkHandoff: SubagentResult | undefined;
  let archived: DispatchRecord[] | undefined;
  if (typeof options.rerank === "function" && subagentResults.length >= 2) {
    try {
      const summaries = subagentResults.map((r) => String(r.result.summary ?? ""));
      const decision = await options.rerank(summaries);
      const winner = decision?.winnerIndex;
      const loser = decision?.loserIndex;
      const winnerValid =
        decision?.reranked === true &&
        Number.isInteger(winner) &&
        winner >= 0 &&
        winner < subagentResults.length;
      const winnerRecord = winnerValid ? subagentResults[winner] : undefined;
      if (winnerRecord) {
        trunkHandoff = winnerRecord.result;
        const loserValid =
          Number.isInteger(loser) && loser >= 0 && loser < subagentResults.length && loser !== winner;
        const loserRecord = loserValid ? subagentResults[loser] : undefined;
        archived = loserRecord ? [loserRecord] : [];
      }
    } catch {
      /* reranking is best-effort — dispatch never throws (RNF-27) */
    }
  }

  const result: DispatchResult = {
    mainAgentTasks,
    subagentResults,
    queued: [...queuedParallel, ...queuedSequential],
  };
  if (trunkHandoff !== undefined) result.trunkHandoff = trunkHandoff;
  if (archived !== undefined) result.archived = archived;
  return result;
}
