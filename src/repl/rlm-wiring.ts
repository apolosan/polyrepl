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
import { narrativeLatencyPercentile, recordNarrativeAttempt } from "./narrative-profile.js";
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
  /** M2: journal-only — the model this call should be attributed to. */
  model?: string;
  /** M3: journal-only turn id. */
  turnId?: string;
  /**
   * D4: the fallback MODELS. The primary rlm runs first; after the current
   * entry is exhausted (abort exhaustion, pre-start refusal, truncation) the
   * ladder restarts FRESH rungs on the next entry.
   */
  modelChain?: ReadonlyArray<{
    model: string;
    llmQuery: (prompt: string, opts?: Record<string, unknown>) => Promise<string>;
  }>;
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
// D5 — the narrative concurrency gate: ONE request per provider on the wire.
// A module-global per-key queue; lower priority wins (reflection = 0 beats the
// other phases = 1), then FIFO. The gate is acquired BEFORE each ladder
// attempt and held until the attempt settles; the wait is JOURNAL metadata
// (gateWaitMs) and is never charged to the provider or to the rung budget.
// ---------------------------------------------------------------------------
interface NarrativeGateWaiter {
  priority: number;
  enqueuedAt: number;
  resolve: (grant: { waitedMs: number; release: () => void }) => void;
}
const narrativeGateQueues = new Map<string, { busy: boolean; busySince: number; waiters: NarrativeGateWaiter[] }>();

/** D5 (tests): drop every queue so a battery never inherits another's waiters. */
export function resetNarrativeGateForTests(): void {
  narrativeGateQueues.clear();
}

/**
 * D5: acquire the per-provider narrative gate. Resolves immediately when the
 * provider is free; otherwise queues (priority, then FIFO) and resolves on the
 * next release with the ms waited. The returned `release` hands the slot to
 * the highest-priority waiter or frees the provider.
 */
export function acquireNarrativeGate(
  key: string,
  priority: number,
  timers?: NarrativeLadderTimers,
): Promise<{ waitedMs: number; release: () => void }> {
  const now = timers?.now ?? Date.now;
  let q = narrativeGateQueues.get(key);
  if (q === undefined) {
    q = { busy: false, busySince: 0, waiters: [] };
    narrativeGateQueues.set(key, q);
  }
  const queue = q;
  const grant = (waitedMs: number): { waitedMs: number; release: () => void } => ({
    waitedMs,
    release: () => {
      const next = [...queue.waiters].sort(
        (a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt,
      )[0];
      if (next !== undefined) {
        queue.waiters.splice(queue.waiters.indexOf(next), 1);
        next.resolve(grant(now() - queue.busySince));
      } else {
        queue.busy = false;
      }
    },
  });
  if (!queue.busy) {
    queue.busy = true;
    queue.busySince = now();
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
    // RF-3120: the primary's profile key (the journal model when the caller named it).
    const primaryKey = callOptions?.model ?? options?.model ?? "primary";
    // D4: the model chain — the primary rlm first, then the labeled backups.
    type Entry = { model?: string; key: string; call: (p: string, o: Record<string, unknown>) => Promise<string> };
    const profiled = (key: string, call: Entry["call"]): Entry["call"] => async (p, o) => {
      const t0 = now();
      try {
        const out = await call(p, o);
        recordNarrativeAttempt(key, { ms: now() - t0, ok: !isReasoningOnlyNarrative(out) });
        return out;
      } catch (err) {
        recordNarrativeAttempt(key, { ms: now() - t0, ok: false });
        throw err;
      }
    };
    const chain: Entry[] = [
      { key: primaryKey, call: profiled(primaryKey, (p, o) => rlm.llmQuery(p, o as never)) },
      ...((callOptions?.modelChain ?? options?.modelChain ?? []).map((e) => ({
        model: e.model,
        key: e.model,
        call: profiled(e.model, e.llmQuery),
      }))),
    ];
    const providerKey = callOptions?.providerKey ?? options?.providerKey;
    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        (timers?.setTimeoutFn ?? setTimeout)(resolve, ms);
      });
    // D5: reflection is served before the older, less urgent phases.
    const gatePriority = phase === "reflection.query" ? 0 : 1;
    // ONE ladder over a slice of the chain. Its state is local, so two ladders (primary + hedge)
    // can run concurrently without sharing rung metadata.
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
            ? await acquireNarrativeGate(providerKey, gatePriority, timers)
            : { waitedMs: 0, release: (): void => {} };
        let answer: string | undefined;
        let caught: unknown;
        try {
          rungMeta = {};
          answer = await attempt(rung, entry.model, entry.call, gate.waitedMs, rungMeta, signal);
        } catch (err) {
          caught = err;
        } finally {
          gate.release();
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
    // RF-3121 (I6): hedge the primary with the first fallback when it is still running at its
    // measured p75 (or half the lease). The first VALID answer wins; the loser is aborted.
    const hedgeDelay = Math.max(
      NARRATIVE_HEDGE_MIN_DELAY_MS,
      narrativeLatencyPercentile(primaryKey, 0.75) ??
        (leaseMs !== undefined && Number.isFinite(leaseMs) && leaseMs > 0 ? leaseMs / 2 : NARRATIVE_HEDGE_DEFAULT_DELAY_MS),
    );
    narrativeCalls += 1;
    if (chain.length < 2) return runLadder(chain, callSignal);
    const primaryCtl = new AbortController();
    const backupCtl = new AbortController();
    const primaryRun = runLadder(chain.slice(0, 1), anySignal([callSignal, primaryCtl.signal]));
    let backupRun: Promise<string> | undefined;
    const startBackup = (): Promise<string> => {
      backupRun ??= runLadder(chain.slice(1), anySignal([callSignal, backupCtl.signal]));
      return backupRun;
    };
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let primaryError: unknown;
      let primaryFailed = false;
      let backupFailed = false;
      const win = (value: string, loser: AbortController): void => {
        if (settled) return;
        settled = true;
        (timers?.clearTimeoutFn ?? clearTimeout)(hedgeTimer as never);
        loser.abort();
        resolve(value);
      };
      const lose = (err: unknown): void => {
        if (settled) return;
        settled = true;
        (timers?.clearTimeoutFn ?? clearTimeout)(hedgeTimer as never);
        reject(err);
      };
      const watchBackup = (): void => {
        startBackup().then(
          (v) => win(v, primaryCtl),
          () => {
            // The primary's error is the one reported (it is the first substantive cause).
            backupFailed = true;
            if (primaryFailed) lose(primaryError);
          },
        );
      };
      const hedgeArmedAt = now();
      const hedgeTimer = (timers?.setTimeoutFn ?? setTimeout)(() => {
        if (settled || backupRun !== undefined) return;
        // A timer that fires before the delay really elapsed (drift) never hedges.
        if (now() - hedgeArmedAt < hedgeDelay) return;
        if (leaseLeftMs() < NARRATIVE_RETRY_MIN_LEASE_MS || !hedgeAllowed()) return;
        hedgesStarted += 1;
        watchBackup();
      }, hedgeDelay);
      primaryRun.then(
        (v) => win(v, backupCtl),
        (err) => {
          primaryFailed = true;
          primaryError = err;
          const terminal =
            callerAborted() ||
            (deadline !== undefined && deadline.expired()) ||
            err instanceof NarrativeDeadlineExceededError;
          if (terminal) return lose(err);
          if (backupRun === undefined) watchBackup(); // D4: the primary is exhausted — the chain goes on
          else if (backupFailed) lose(err);
        },
      );
    });
  };
}

/** RF-3122: the measured narrative output throughput (NARRATIVE_POOL_TOKEN_CAPACITY / 60 s). */
export const NARRATIVE_TOKENS_PER_SECOND = 180;
/** RF-3121: a fast model never hedges sooner than this (no duplicate-call storms). */
export const NARRATIVE_HEDGE_MIN_DELAY_MS = 1_000;
/** RF-3121: the hedge delay when neither a profile nor a lease is known. */
export const NARRATIVE_HEDGE_DEFAULT_DELAY_MS = 8_000;
/** RF-3121 / D4: hedges may be at most this share of narrative calls. */
export const NARRATIVE_HEDGE_MAX_SHARE = 0.15;
let narrativeCalls = 0;
let hedgesStarted = 0;
function hedgeAllowed(): boolean {
  return hedgesStarted < Math.max(1, Math.floor(NARRATIVE_HEDGE_MAX_SHARE * narrativeCalls));
}
/** RF-3121 (tests): reset the hedge budget counters. */
export function resetNarrativeHedgeForTests(): void {
  narrativeCalls = 0;
  hedgesStarted = 0;
}