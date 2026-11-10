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

import { createHostRegistryBackend } from "../rlm/backend.js";
import type { NarrativeDeadline } from "./narrative-deadline.js";
import { isReasoningOnlyNarrative } from "./narrative-text.js";
import { MIN_ANSWER_TOKENS } from "./narrative-budget.js";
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
}

export function narrativeQueryFor(
  rlm: Rlm | null | undefined,
  signal?: AbortSignal,
  deadline?: NarrativeDeadline,
  options?: NarrativeCallOptions,
): ((prompt: string, opts?: NarrativeCallOptions) => Promise<string>) | undefined {
  if (!rlm) return undefined;
  // RF-NARR-REG (C3): the PER-CALL timeout is the call's own budget and is no
  // longer silently reduced to the shared window's remainder. The shared deadline
  // stays the backstop (its abort signal cancels the call and its `run()` wrapper
  // rejects the promise), but it must not CONSTRUCT a window smaller than the
  // work: clamping the per-call timeout to `deadline.remainingMs()` made every
  // narrative call unsatisfiable inside a 12 s window.
  const timeoutMs = narrativeTimeoutMs();

  let combinedSignal: AbortSignal | undefined = signal;
  if (deadline) {
    const ds = deadline.signal;
    if (signal) {
      const AS = AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal };
      if (typeof AS.any === "function") {
        combinedSignal = AS.any([signal, ds]);
      } else {
        const c = new AbortController();
        const abort = () => c.abort();
        if (signal.aborted || ds.aborted) c.abort();
        else {
          signal.addEventListener("abort", abort, { once: true });
          ds.addEventListener("abort", abort, { once: true });
        }
        combinedSignal = c.signal;
      }
    } else {
      combinedSignal = ds;
    }
  }

  return (prompt: string, callOptions?: NarrativeCallOptions) => {
    const budget = callOptions?.maxTokens ?? options?.maxTokens;
    const thinking = callOptions?.thinkingBudgetTokens ?? options?.thinkingBudgetTokens;
    // RF-NARR-ACCT-01: the journal must know WHICH phase the call belongs to
    // and WHICH rung of the ladder it is — the incident was undiagnosable
    // without them.
    const phase = callOptions?.phase;
    const run = (
      extra?: { noThinking?: boolean; maxTokens?: number },
      rung?: number,
    ): Promise<string> =>
      rlm.llmQuery(prompt, {
        signal: combinedSignal,
        useTools: false,
        timeoutMs,
        ...(budget !== undefined ? { maxTokens: budget } : {}),
        ...(thinking !== undefined ? { thinkingBudgetTokens: thinking } : {}),
        ...(extra ?? {}),
        ...(rung !== undefined ? { rung } : {}),
        ...(phase !== undefined ? { phase } : {}),
      });
    // RF-NARR-BUDGET-05: a reasoning-only answer carries no prose - retry ONCE
    // with the reasoning disabled, so a provider that ignores the thinking
    // budget still yields the section body.
    // RF-NARR-POOL-02: the retry keeps the PHASE ceiling. With the reasoning
    // disabled the whole ceiling is answer room, so a doubled ceiling only asks
    // for a body twice as long as the section publishes - and a call that long
    // cannot fit the 20 s window, which is how the retry used to kill the
    // [REFLECTION] instead of saving it.
    return run(undefined, 1).then((answer) => {
      if (!isReasoningOnlyNarrative(answer)) return answer;
      const retryBudget = Math.max(budget ?? MIN_ANSWER_TOKENS, MIN_ANSWER_TOKENS);
      // RF-NARR-ACCT-01: the escalation is rung 2 — the journal must show it.
      return run({ noThinking: true, maxTokens: retryBudget }, 2);
    });
  };
}
