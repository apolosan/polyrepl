// RF-94: pure helper that decides whether the active session gets a sub-LLM
// (RLM) wired in, and constructs it when the gate is open. Extracted from the
// tool layer so the wiring decision + construction is unit-testable without
// spawning a real subprocess or stubbing the whole execute() flow.
//
// Gating rule (mirrors the legacy luarepl tool):
//   process.env.LUAREPL_RLM !== "0"     (default on; LUAREPL_RLM=0 disables)
//   AND ctx.modelRegistry is present
//   AND ctx.model is present
//
// When the gate is closed, returns null — the caller MUST degrade gracefully
// (notice-only fallback in generateContext/generateReflection).

import { anySignal } from "./abort-signals.js";
import { createHostRegistryBackend } from "../rlm/backend.js";
import {
  NarrativeDeadlineExceededError,
  type NarrativeDeadline,
} from "./narrative-deadline.js";
import { isReasoningOnlyNarrative } from "./narrative-text.js";
import {
  MIN_ANSWER_TOKENS,
  NARRATIVE_RUNG_MS,
  NARRATIVE_RUNG_SAFETY_MARGIN_MS,
  narrativeRungMs,
  narrativeRungNoThinking,
} from "./narrative-budget.js";
import { createRlm, type Rlm } from "../rlm/llm-query.js";
import { appendEvent } from "./journal.js";
import { buildSubLlmToolHooks } from "../mcp/runtime.js";

/** Minimal ctx shape the helper reads. Loosely typed to keep the seam stable. */
export interface RlmCtx {
  cwd?: string;
  modelRegistry?: unknown;
  model?: unknown;
  /**
   * RF-221: host session identity. Needed because provider session-affinity
   * headers (opencode family) are attached on the main-agent path only, never on
   * a direct modelRegistry.complete() call from an extension.
   */
  sessionManager?: { getSessionId?: () => unknown } | undefined;
}

/**
 * RF-221: reads the host session id without ever letting it break the sub-LLM.
 * A disposed/absent session manager, a throwing accessor, or a non-string value
 * all degrade to `undefined` (no header) rather than failing the turn.
 */
function readSessionId(ctx: RlmCtx): string | undefined {
  try {
    const id = ctx.sessionManager?.getSessionId?.();
    return typeof id === "string" && id.trim().length > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Process env contract — tests inject a fake getter to pin values without mutating process.env. */
export interface BuildSessionRlmEnv {
  LUAREPL_RLM?: string | undefined;
}
export type EnvGetter = () => BuildSessionRlmEnv;

/**
 * Build an RLM (sub-LLM) for the current session, or null when the gate is closed.
 *
 * @param ctx          Tool ctx from the pi host (carries cwd, modelRegistry, model).
 * @param projectRoot  Absolute path used as journal destination for sub-LLM events.
 * @param envGetter    Defaults to reading process.env (tests inject a stub).
 */
export function buildSessionRlm(
  ctx: RlmCtx,
  projectRoot: string,
  envGetter: EnvGetter = () => process.env,
): Rlm | null {
  const env = envGetter();
  if (env.LUAREPL_RLM === "0") return null;
  if (!ctx.modelRegistry || !ctx.model) return null;
  const journalPath = `${projectRoot}/.agent/events.log`;
  return createRlm({
    backend: createHostRegistryBackend(
      ctx.modelRegistry as Parameters<typeof createHostRegistryBackend>[0],
      ctx.model as Parameters<typeof createHostRegistryBackend>[1],
      readSessionId(ctx),
      // RF-NMCP-008: every sub-LLM call gets the native MCP tool loop (or the
      // legacy no-tools shape when the layer is disabled).
      buildSubLlmToolHooks(projectRoot),
    ),
    budget: {},
    onEvent: (e) =>
      appendEvent(journalPath, {
        event: `sub_llm_${e.type.replace("sub_llm_", "")}`,
        ...e,
      }),
  });
}

// ---------------------------------------------------------------------------
// RF-NMCP-024 / RF-NMCP-025 — the NARRATIVE sub-LLM seam (slowness field
// defect 2026-10-20).
//
// The three per-turn generators ([CONTEXT], [SITUATION], [REFLECTION])
// [REFLECTION]) produce single-shot prose/JSON and never execute an MCP tool
// (1 of 43 observed windows contained one), yet since commit 8fc3681 every one
// of their calls carried the full 48-tool schema (~25 KB / ~6.5 K tokens) plus
// a possible tool round — journal p50 went 4.2 s -> 66 s. These two helpers are
// the ONE place that decides "narrative": tool-less (Strategy: per-call-site
// flag) and deadline-bounded (Deadline pattern). The REPL host-call path
// (llm_query/rlm_query/mcp.* from a script) keeps buildSessionRlm's default.
// ---------------------------------------------------------------------------

/** RF-NMCP-025: default per-narrative-call provider deadline (ms). */
export const NARRATIVE_TIMEOUT_DEFAULT_MS = 20_000;
/** RF-NMCP-025: clamp bounds — 100 ms floor, 600 s ceiling (D27/RF-NARR-REG). */
export const NARRATIVE_TIMEOUT_MIN_MS = 100;
export const NARRATIVE_TIMEOUT_MAX_MS = 600_000;

/**
 * RF-NMCP-025: resolve the narrative deadline from the environment.
 * `POLYREPL_RLM_TIMEOUT_MS` (positive integer, clamped); junk/absent = default.
 * Pure function (env injected) so tests never mutate process.env.
 */
export function narrativeTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.POLYREPL_RLM_TIMEOUT_MS;
  if (raw === undefined || String(raw).trim() === "") return NARRATIVE_TIMEOUT_DEFAULT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return NARRATIVE_TIMEOUT_DEFAULT_MS;
  const asInt = Math.trunc(parsed);
  // Baseline semantics: non-positive / junk -> default; positive below min -> min.
  if (asInt <= 0) return NARRATIVE_TIMEOUT_DEFAULT_MS;
  if (asInt < NARRATIVE_TIMEOUT_MIN_MS) return NARRATIVE_TIMEOUT_MIN_MS;
  return Math.min(asInt, NARRATIVE_TIMEOUT_MAX_MS);
}

/**
 * RF-NMCP-024: build the query function the four narrative generators consume —
 * `useTools: false` + the RF-NMCP-025 deadline + the turn's abort signal.
 * Returns undefined when no sub-LLM is wired so every generator keeps its
 * notice-only degradation path (RF-69 / RNF-27).
 *
 * RF-NARR-LAT-03: [options.maxTokens] is the phase OUTPUT-token budget and is
 * forwarded verbatim to the backend — the caller owns the value per phase.
 */
/**
 * RF-NARR-BUDGET-02/05: the per-call budget options of a narrative query.
 * `maxTokens` is the ANSWER room plus the thinking budget (the provider
 * ceiling); `thinkingBudgetTokens` bounds the reasoning inside it.
 */
export interface NarrativeCallOptions {
  maxTokens?: number;
  thinkingBudgetTokens?: number;
  /**
   * RF-NARR-ACCT-01: the narrative phase this call belongs to
   * ("context.query", "situation.query", "reflection.query"). It is journal
   * metadata ONLY — it is never sent to the provider.
   */
  phase?: string;
  /** RF-NARR-CAP-01: the per-call signal (aborted by the phase cap); joins the turn signals. */
  signal?: AbortSignal;
  /**
   * RF-NARR-LADDER-08: the phase lease (ms) this call is subordinate to. The rung
   * budgets derive from it and an unaffordable escalation is refused
   * (RF-NARR-LADDER-07). Ladder metadata ONLY — never sent to the provider.
   */
  leaseMs?: number;
  /**
   * RF-NARR-TRUNC-05/06: a `stopReason: "length"` answer is a FAILED rung (the
   * ladder escalates; the last rung rejects with NARRATIVE_TRUNCATED) instead of
   * a body the caller publishes half-written. Never sent to the provider.
   */
  rejectTruncated?: boolean;
  /**
   * D5: the concurrency gate key — ONE narrative request per provider on the
   * wire. When absent, no gate is acquired (legacy direct-caller compat).
   */
  providerKey?: string;
  /** RF-3125: the providerKey gate is ADAPTIVE (AIMD, up to NARRATIVE_GATE_MAX_CONCURRENCY) instead of one slot. */
  adaptiveGate?: boolean;
  /** M2: journal-only — the model this call should be attributed to. */
  model?: string;
  /** M3: journal-only turn id. */
  turnId?: string;
  /** M2: the ladder stamps the ANSWERING entry's model here for the journal. */
  modelTrace?: { model?: string; rung?: number };
}

/** D5: the clock of the narrative concurrency gate (tests inject fakes). */
export interface NarrativeLadderTimers {
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

/**
 * RF-3117: the class of a non-abort provider failure. The journal holds every class:
 * EmptyResponseError (438), timeouts (50), overloaded (27), connection errors (14), rate limits (3),
 * unsupported model / bad request (permanent).
 */
export type ProviderFailureClass = "transient" | "empty" | "permanent";
const TRANSIENT_FAILURE_RE =
  /overloaded|rate[_ -]?limit|\b429\b|\b5\d\d\b|timed? ?out|timeout|connection (?:error|reset|refused)|econnreset|etimedout|eai_again|socket hang up|fetch failed|network error|server_error|status code \(no body\)/i;
export function classifyProviderFailure(err: unknown): ProviderFailureClass {
  if (err instanceof Error && (err.name === "EmptyResponseError" || err.message.startsWith("EMPTY_RESPONSE"))) {
    return "empty";
  }
  return TRANSIENT_FAILURE_RE.test(err instanceof Error ? err.message : String(err)) ? "transient" : "permanent";
}
/** RF-3117: a retry is attempted only when this much lease is left after the wait. */
export const NARRATIVE_RETRY_MIN_LEASE_MS = 3_000;
/** RF-3117: the longest wait a retry may cost (Retry-After included). */
export const NARRATIVE_RETRY_MAX_WAIT_MS = 5_000;
/** RF-3117: Retry-After (seconds) when the provider sent one, else a 250-750 ms jitter. */
function retryWaitMs(err: unknown): number {
  const m = /retry[-_ ]?after["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/i.exec(err instanceof Error ? err.message : String(err));
  const wanted = m ? Number(m[1]) * 1_000 : 250 + Math.floor(Math.random() * 500);
  return Math.min(Math.max(wanted, 1), NARRATIVE_RETRY_MAX_WAIT_MS);
}

/** RF-NARR-TRUNC-06: every affordable rung answered with a length-truncated body. */
export class NarrativeTruncatedError extends Error {
  readonly phase: string;
  /** RF-NARR-CAUSE-02: the substantive cause carried onto the refusal. */
  firstCause?: string;
  constructor(phase: string) {
    super(`NARRATIVE_TRUNCATED: ${phase} (stopReason=length on the last rung)`);
    this.name = "NarrativeTruncatedError";
    this.phase = phase;
  }
}

// ---------------------------------------------------------------------------
// D5 — the narrative concurrency gate, per provider key. A plain key admits ONE
// request on the wire; an ADAPTIVE key (RF-3125) admits up to
// NARRATIVE_GATE_MAX_CONCURRENCY, halved on each transient provider failure and
// +1 per success (AIMD, floor 1). The queue is served by urgency (lower priority
// first), then FIFO. The wait is journal metadata (gateWaitMs), never charged to
// the provider or to the rung budget.
// ---------------------------------------------------------------------------
export const NARRATIVE_GATE_MAX_CONCURRENCY = 4;
type GateOutcome = "ok" | "overload";
interface NarrativeGateWaiter {
  priority: number;
  enqueuedAt: number;
  resolve: (grant: { waitedMs: number; release: (outcome?: GateOutcome) => void }) => void;
}
interface NarrativeGateQueue { active: number; capacity: number; adaptive: boolean; busySince: number; waiters: NarrativeGateWaiter[] }
const narrativeGateQueues = new Map<string, NarrativeGateQueue>();

/** D5 (tests): drop every queue so a battery never inherits another's waiters. */
export function resetNarrativeGateForTests(): void {
  narrativeGateQueues.clear();
}

/** RF-3125: the current concurrency allowed for an adaptive key (the maximum when never seen). */
export function narrativeGateCapacity(key: string): number {
  return narrativeGateQueues.get(key)?.capacity ?? NARRATIVE_GATE_MAX_CONCURRENCY;
}

/** RF-3125: the gate priority of a narrative phase — reflection, then situation, then the rest. */
export function narrativeGatePriority(phase: string): number {
  return phase === "reflection.query" ? 0 : phase === "situation.query" ? 1 : 2;
}

/**
 * D5 / RF-3125: acquire a slot of the per-provider narrative gate. Resolves at once while the key
 * has a free slot; otherwise queues (priority, then FIFO). `release(outcome)` feeds the AIMD
 * controller of an adaptive key and hands freed slots to the most urgent waiters.
 */
export function acquireNarrativeGate(
  key: string,
  priority: number,
  timers?: NarrativeLadderTimers,
  adaptive = false,
): Promise<{ waitedMs: number; release: (outcome?: GateOutcome) => void }> {
  const now = timers?.now ?? Date.now;
  let q = narrativeGateQueues.get(key);
  if (q === undefined) {
    q = { active: 0, capacity: adaptive ? NARRATIVE_GATE_MAX_CONCURRENCY : 1, adaptive, busySince: 0, waiters: [] };
    narrativeGateQueues.set(key, q);
  }
  const queue = q;
  const dispatch = (): void => {
    while (queue.active < queue.capacity && queue.waiters.length > 0) {
      const next = [...queue.waiters].sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt)[0]!;
      queue.waiters.splice(queue.waiters.indexOf(next), 1);
      queue.active += 1;
      // A plain key keeps the D5 contract (wait measured from when the wire became busy).
      next.resolve(grant(now() - (queue.adaptive ? next.enqueuedAt : queue.busySince)));
    }
  };
  const grant = (waitedMs: number): { waitedMs: number; release: (outcome?: GateOutcome) => void } => {
    let released = false;
    return {
      waitedMs,
      release: (outcome?: GateOutcome) => {
        if (released) return;
        released = true;
        queue.active = Math.max(0, queue.active - 1);
        if (queue.adaptive && outcome === "overload") queue.capacity = Math.max(1, Math.floor(queue.capacity / 2));
        else if (queue.adaptive && outcome === "ok") queue.capacity = Math.min(NARRATIVE_GATE_MAX_CONCURRENCY, queue.capacity + 1);
        dispatch();
      },
    };
  };
  if (queue.active < queue.capacity && queue.waiters.length === 0) {
    if (queue.active === 0) queue.busySince = now();
    queue.active += 1;
    return Promise.resolve(grant(0));
  }
  return new Promise((resolve) => {
    queue.waiters.push({ priority, enqueuedAt: now(), resolve });
  });
}

export function narrativeQueryFor(
  rlm: Rlm | null | undefined,
  signal?: AbortSignal,
  deadline?: NarrativeDeadline,
  options?: NarrativeCallOptions,
  timers?: NarrativeLadderTimers,
): ((prompt: string, opts?: NarrativeCallOptions) => Promise<string>) | undefined {
  if (!rlm) return undefined;
  const now = timers?.now ?? Date.now;
  // RF-NARR-REG (C3): the PER-CALL timeout is the call's own budget and is no
  // longer silently reduced to the shared window's remainder. The shared deadline
  // stays the backstop (its abort signal cancels the call and its `run()` wrapper
  // rejects the promise), but it must not CONSTRUCT a window smaller than the
  // work. The per-call timeout is now the NOMINAL ladder rung value — a provider
  // HINT only (RF-NARR-LADDER-06 amended: the host never cuts a rung; the phase
  // lease is enforced by the deadline's per-call cap).
  const combinedSignal = anySignal([signal, deadline?.signal]);
  return async (prompt: string, callOptions?: NarrativeCallOptions) => {
    const budget = callOptions?.maxTokens ?? options?.maxTokens;
    const thinking = callOptions?.thinkingBudgetTokens ?? options?.thinkingBudgetTokens;
    // RF-NARR-ACCT-01: the journal must know WHICH phase the call belongs to
    // and WHICH rung of the ladder it is — the incident was undiagnosable
    // without them.
    const phase = callOptions?.phase ?? "narrative.query";
    const callSignal = anySignal([combinedSignal, callOptions?.signal]);
    // RF-NARR-LADDER-03: an expired deadline or an aborted caller signal rejects
    // BEFORE any attempt — a cancelled turn never pays for another call.
    const callerAborted = (): boolean => callSignal !== undefined && callSignal.aborted;
    if (deadline !== undefined && deadline.expired()) {
      throw new NarrativeDeadlineExceededError(phase);
    }
    if (callerAborted()) {
      throw new NarrativeDeadlineExceededError(phase);
    }
    const leaseMs = callOptions?.leaseMs ?? options?.leaseMs;
    const rejectTruncated = (callOptions?.rejectTruncated ?? options?.rejectTruncated) === true;
    const startedAt = now();
    const rungBudget = (rung: number): number => narrativeRungMs(rung, leaseMs);
    // RF-NARR-LADDER-07: what is left of the lease AND of the shared pool.
    const leaseLeftMs = (): number =>
      Math.min(
        leaseMs !== undefined && Number.isFinite(leaseMs) && leaseMs > 0
          ? leaseMs - (now() - startedAt)
          : Number.POSITIVE_INFINITY,
        deadline !== undefined ? deadline.remainingMs() : Number.POSITIVE_INFINITY,
      );
    const attempt = (
      rung: number,
      entryModel: string | undefined,
      callLlm: (p: string, o: Record<string, unknown>) => Promise<string>,
      gateWaitMs: number,
      meta: { stopReason?: string },
      signal: AbortSignal | undefined,
    ): Promise<string> => {
      const noThinking = narrativeRungNoThinking(rung);
      // RF-NARR-POOL-02: a no-thinking rung keeps the PHASE answer-room ceiling
      // (max(budget, 1024)) — never twice it.
      const maxTokens = noThinking
        ? Math.max(budget ?? MIN_ANSWER_TOKENS, MIN_ANSWER_TOKENS)
        : budget;
      const rungMs = rungBudget(rung);
      // RF-3122: the ceiling the remaining lease can pay at the measured throughput.
      const leftMs = leaseLeftMs();
      const maxCeilingTokens = Number.isFinite(leftMs)
        ? Math.floor((Math.max(0, leftMs) / 1_000) * NARRATIVE_TOKENS_PER_SECOND)
        : undefined;
      return callLlm(prompt, {
        ...(maxCeilingTokens !== undefined ? { maxCeilingTokens } : {}),
        // RF-NMCP-024.7: the caller's signal reaches the provider by identity.
        ...(signal !== undefined ? { signal } : {}),
        useTools: false,
        timeoutMs: rungMs,
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        ...(thinking !== undefined && !noThinking ? { thinkingBudgetTokens: thinking } : {}),
        ...(noThinking ? { noThinking: true } : {}),
        ...(rejectTruncated
          ? {
              onResponse: (m: { stopReason?: string }) => {
                meta.stopReason = m.stopReason;
              },
            }
          : {}),
        ...(gateWaitMs > 0 ? { gateWaitMs } : {}),
        ...(entryModel !== undefined ? { model: entryModel } : {}),
        ...(callOptions?.turnId !== undefined ? { turnId: callOptions.turnId } : {}),
        rung,
        phase,
      });
    };
    // RF-3126: ONE entry — the model pi selected for the main agent; polyrepl never adds backups.
    type Entry = { model?: string; key: string; call: (p: string, o: Record<string, unknown>) => Promise<string> };
    const chain: Entry[] = [{ key: "primary", call: (p, o) => rlm.llmQuery(p, o as never) }];
    const providerKey = callOptions?.providerKey ?? options?.providerKey;
    const adaptiveGate = (callOptions?.adaptiveGate ?? options?.adaptiveGate) === true;
    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        (timers?.setTimeoutFn ?? setTimeout)(resolve, ms);
      });
    // D5 / RF-3125: reflection, then situation, then the older, less urgent phases.
    const gatePriority = narrativeGatePriority(phase);
    const runLadder = async (entries: Entry[], signal: AbortSignal | undefined): Promise<string> => {
      const aborted = (): boolean => callerAborted() || signal?.aborted === true;
      // Per-attempt response meta: a late callback of a timed-out rung can never
      // mark the NEXT rung's answer as truncated.
      let rungMeta: { stopReason?: string } = {};
      // D6: the FIRST substantive failure's cause, carried onto the refusal so
      // the envelope never says "budget" when the truth is reasoning-only or a
      // length-cut body.
      let firstSubstantiveCause: string | undefined;
      // RF-3117: ONE classified retry per model entry.
      let retriedEntry = false;
      let chainIndex = 0;
      let rung = 1;
      for (;;) {
        const entry = entries[chainIndex]!;
        // D5: the gate is acquired BEFORE the attempt and held until it settles.
        const gate =
          providerKey !== undefined
            ? await acquireNarrativeGate(providerKey, gatePriority, timers, adaptiveGate)
            : { waitedMs: 0, release: (_outcome?: "ok" | "overload"): void => {} };
        let answer: string | undefined;
        let caught: unknown;
        try {
          rungMeta = {};
          answer = await attempt(rung, entry.model, entry.call, gate.waitedMs, rungMeta, signal);
        } catch (err) {
          caught = err;
        } finally {
          // RF-3125: the AIMD controller learns from every attempt (abort/deadline stay neutral).
          gate.release(
            answer !== undefined ? "ok" : caught !== undefined && classifyProviderFailure(caught) === "transient" ? "overload" : undefined,
          );
        }
        const lastRung = rung >= NARRATIVE_RUNG_MS.length;
        const stampTrace = (): void => {
          if (callOptions !== undefined && entry.model !== undefined) {
            callOptions.modelTrace = { model: entry.model, rung };
          }
        };
        const restart = (): boolean => {
          if (chainIndex + 1 < entries.length) {
            chainIndex += 1;
            retriedEntry = false;
            rung = 1; // D4: FRESH rungs on the next model
            return true;
          }
          return false;
        };
        if (answer !== undefined) {
          const truncated = rejectTruncated && rungMeta.stopReason === "length";
          if (!truncated && !isReasoningOnlyNarrative(answer)) {
            stampTrace();
            return answer;
          }
          firstSubstantiveCause = truncated ? "truncated" : "reasoning-only";
          if (lastRung) {
            if (truncated) {
              if (restart()) continue;
              const err = new NarrativeTruncatedError(phase);
              err.firstCause = firstSubstantiveCause;
              throw err;
            }
            // RF-NARR-BUDGET-05: a reasoning-only answer on the LAST (already
            // reasoning-off) rung is returned verbatim — the caller's
            // normalization owns the verdict.
            stampTrace();
            return answer;
          }
        } else {
          const isDeadlineError =
            caught instanceof NarrativeDeadlineExceededError ||
            (caught instanceof Error && caught.message.startsWith("NARRATIVE_DEADLINE_EXCEEDED"));
          const deadlineDead = deadline !== undefined && deadline.expired();
          const isAbortLike =
            caught instanceof Error &&
            (caught.name === "ProviderAbortedError" ||
              caught.message.startsWith("PROVIDER_ABORTED") ||
              /operation was aborted/i.test(caught.message));
          // RF-NARR-LADDER-03: a deadline/aborted-signal rejection is terminal.
          if (isDeadlineError || deadlineDead || aborted()) throw caught;
          if (!isAbortLike) {
            // RF-3117: classify instead of giving up — transient / empty answers get ONE jittered retry
            // on the same model and rung, a permanent failure goes straight to the next model.
            const failure = classifyProviderFailure(caught);
            if (failure !== "permanent" && !retriedEntry) {
              const wait = retryWaitMs(caught);
              if (leaseLeftMs() - wait >= NARRATIVE_RETRY_MIN_LEASE_MS) {
                retriedEntry = true;
                await sleep(wait);
                if (aborted() || (deadline !== undefined && deadline.expired())) throw caught;
                continue;
              }
            }
            if (restart()) continue;
            throw caught;
          }
          if (lastRung) {
            if (restart()) continue;
            throw caught;
          }
        }
        // RF-NARR-LADDER-07: a rung the lease cannot pay for is REFUSED before any
        // provider call — the section degrades instead of being cut mid-flight.
        if (leaseLeftMs() < rungBudget(rung + 1) + NARRATIVE_RUNG_SAFETY_MARGIN_MS) {
          if (restart()) continue;
          throw new NarrativeDeadlineExceededError(phase, "pre-start", firstSubstantiveCause);
        }
        rung += 1;
      }
    };
    return runLadder(chain, callSignal);
  };
}

/** RF-3122: the measured narrative output throughput (NARRATIVE_POOL_TOKEN_CAPACITY / 60 s). */
export const NARRATIVE_TOKENS_PER_SECOND = 180;
