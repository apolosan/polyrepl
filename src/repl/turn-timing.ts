// src/repl/turn-timing.ts
//
// RF-NARR-ACCT-02: the turn accounts for ITSELF.
//
// The journal's `turn` event reports the SCRIPT duration only (the backend
// measures the script, not the turn). That made the whole-turn acceptance
// criteria unmeasurable: A9 (script + narrative + finalization <= the
// ceiling), A15 (an unlabelled turn always ends inside 60 000 ms) and A16 (a
// labelled turn ends inside its grant) all need the WALL clock of the turn and
// the QUEUE wait that precedes it.
//
// Two events carry it:
//
//   turn_entry  the request arrived — the effective ceiling and the label;
//   turn_end    the turn finished — the wall clock and the queue wait.
//
// The ceiling resolution follows Amendment D (owner decision, 2026-11-10):
// the 60 000 ms ceiling binds UNLABELLED turns only; a labelled turn complies
// with the grant the caller gave, with no floor. A turn is labelled when the
// tolerance flag is set or when an explicit timeout_ms > 60 000 is passed —
// both are explicit parameters, never an inference.
import { appendEvent } from "./journal.js";
import {
  NARRATIVE_FINALIZATION_RESERVE_MS,
  TURN_CEILING_MS,
} from "./narrative-deadline.js";

/** The hard maximum a grant may reach (the tool schema's upper bound). */
export const TURN_TIMEOUT_MAX_MS = 1_800_000;
/** The documented default grant when the caller passes none. */
export const TURN_TIMEOUT_DEFAULT_MS = 120_000;
/** The documented lower bound (the tool schema's minimum). */
export const TURN_TIMEOUT_MIN_MS = 100;

/**
 * PRE-3: the ONE timeout rule of the six backends.
 *
 * The backends had drifted: js/julia/sbcl/shell clamped the caller's
 * timeout_ms, lua/python did not clamp at all, and the DEFAULTS were 120 000
 * (js/lua/python), 60 000 (julia), 30 000 (sbcl) and 10 000 (shell) — while
 * the REGISTERED tool (polyrepl, the only one pi sees since RF-99) documents
 * "default 120000" for every language. The agent was told one contract and
 * given another.
 *
 * The clamp is defence in depth: the typebox schema already rejects a value
 * outside [100, 1 800 000], so this only matters for a caller that reaches
 * the backend directly.
 */
export function clampTurnTimeoutMs(value: number | undefined): number {
  const raw =
    typeof value === "number" && Number.isFinite(value)
      ? Math.trunc(value)
      : TURN_TIMEOUT_DEFAULT_MS;
  return Math.min(TURN_TIMEOUT_MAX_MS, Math.max(TURN_TIMEOUT_MIN_MS, raw));
}

/** The effective ceiling of one turn. */
export interface TurnCeiling {
  /** The ceiling the turn must finish inside. */
  ceilingMs: number;
  /** Whether the turn carries the timeout-tolerance label. */
  tolerant: boolean;
  /** Which explicit signal produced the label. */
  tolerantBy: "none" | "flag" | "timeout_ms";
}

/**
 * Resolve the turn ceiling.
 *
 *   unlabelled => 60 000 ms, whatever timeout_ms says (the ceiling binds the
 *                  WHOLE turn, and a long script may not push the turn past it);
 *   labelled   => the caller's grant (timeout_ms), clamped by the hard
 *                  maximum, with NO floor — a grant below 60 000 ms is honored.
 */
export function resolveTurnCeilingMs(opts: {
  timeoutMs?: number;
  /** The explicit tolerance flag (the tool parameter, never inferred). */
  tolerance?: boolean;
}): TurnCeiling {
  const explicit =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs)
      ? Math.trunc(opts.timeoutMs)
      : undefined;
  const byFlag = opts.tolerance === true;
  const byTimeout = explicit !== undefined && explicit > TURN_CEILING_MS;
  if (!byFlag && !byTimeout) {
    return { ceilingMs: TURN_CEILING_MS, tolerant: false, tolerantBy: "none" };
  }
  const grant =
    explicit !== undefined
      ? Math.max(0, Math.min(TURN_TIMEOUT_MAX_MS, explicit))
      : TURN_TIMEOUT_DEFAULT_MS;
  return {
    ceilingMs: grant,
    tolerant: true,
    tolerantBy: byFlag ? "flag" : "timeout_ms",
  };
}

/**
 * PRE-1: the SCRIPT deadline of one turn.
 *
 *   labelled   => the caller's grant, clamped to [TURN_TIMEOUT_MIN, MAX];
 *   unlabelled => min(explicit timeout_ms or the documented default, the
 *                  ceiling minus the finalization reserve) — a smaller
 *                  explicit timeout is honoured, a larger one is cut at the
 *                  ceiling so the whole turn (script + narrative) ends inside
 *                  60 000 ms (owner instruction 2026-11-10).
 */
export function scriptDeadlineMs(
  ceiling: TurnCeiling,
  explicitTimeoutMs?: number,
): number {
  const explicit =
    typeof explicitTimeoutMs === "number" && Number.isFinite(explicitTimeoutMs)
      ? Math.trunc(explicitTimeoutMs)
      : undefined;
  if (ceiling.tolerant) {
    const grant = explicit ?? TURN_TIMEOUT_DEFAULT_MS;
    return Math.min(TURN_TIMEOUT_MAX_MS, Math.max(TURN_TIMEOUT_MIN_MS, grant));
  }
  const bounded = Math.min(
    explicit ?? TURN_TIMEOUT_DEFAULT_MS,
    ceiling.ceilingMs - NARRATIVE_FINALIZATION_RESERVE_MS,
  );
  return Math.max(TURN_TIMEOUT_MIN_MS, bounded);
}

/**
 * Journal the arrival of a turn: the effective ceiling and the label.
 *
 * The write NEVER breaks the turn: the journal is observability, not the
 * contract, and a hostile project root (an unwritable path, a null byte) must
 * not turn a working script into a failed turn.
 */
export function appendTurnEntry(journalPath: string, ceiling: TurnCeiling): void {
  try {
    appendEvent(journalPath, {
      event: "turn_entry",
      ceilingMs: ceiling.ceilingMs,
      tolerant: ceiling.tolerant,
      tolerantBy: ceiling.tolerantBy,
    });
  } catch {
    /* observability never breaks the turn */
  }
}

/**
 * Journal the end of a turn: the wall clock, the queue wait and the ceiling.
 * Like the entry, the write never breaks the turn.
 */
export function appendTurnEnd(
  journalPath: string,
  ceiling: TurnCeiling,
  end: { wallMs: number; queueWaitMs: number; status: string },
): void {
  try {
    appendEvent(journalPath, {
      event: "turn_end",
      ceilingMs: ceiling.ceilingMs,
      tolerant: ceiling.tolerant,
      tolerantBy: ceiling.tolerantBy,
      wallMs: Math.max(0, Math.trunc(end.wallMs)),
      queueWaitMs: Math.max(0, Math.trunc(end.queueWaitMs)),
      status: end.status,
    });
  } catch {
    /* observability never breaks the turn */
  }
}
