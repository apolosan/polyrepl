// src/repl/degradation-cause.ts
//
// RF-NARR-CAUSE-01 / RF-NARR-LADDER-01: the typed vocabulary of a degraded
// narrative section, and the quality ladder that says where a body came from.
//
// The 2026-11-10 incident degraded on EVERY turn and the envelope only said
// "situação degradada": a reader could not tell a starved budget from a
// provider outage from a reasoning-only answer, so the next diagnosis cost a
// whole session of journal archaeology. The plan (docs/TIMEOUT_PLAN.md §5.4,
// invariant 7) requires every degraded section to name EXACTLY ONE typed
// cause, and the [LEARNING] section to list it.
//
// The taxonomy is closed on purpose: a cause that cannot be named is a cause
// that cannot be fixed.
//
//   budget         the narrative window (or a phase lease) was exhausted
//   reasoning-only the provider answered with the deliberation instead of prose
//   truncated      the provider answered with a length-cut body (never published)
//   provider       the provider failed, errored or answered empty
//   no-model       no sub-LLM was available at all
//   cache-miss     the cached reading was absent (the situation cache, I4)
//
// The quality ladder says where a section's body came from:
//
//   model        a fresh model body
//   stale-model  a body carried from an earlier turn
//   deterministic the deterministic fallback
//   omitted      the section is not rendered at all
import { NarrativeDeadlineExceededError } from "./narrative-deadline.js";

/** The closed set of degradation causes. */
export type NarrativeDegradationCause =
  | "budget"
  | "reasoning-only"
  | "truncated"
  | "provider"
  | "no-model"
  | "cache-miss";

/** Where a narrative section's body came from. */
export type NarrativeQuality = "model" | "stale-model" | "deterministic" | "omitted";

/** RF-NARR-CAUSE-01: the closed BASE taxonomy of a degraded section. */
export const NARRATIVE_DEGRADATION_CAUSES: readonly NarrativeDegradationCause[] = [
  "budget",
  "reasoning-only",
  "provider",
  "no-model",
  "cache-miss",
];

/**
 * RF-NARR-CAUSE-02 / RF-NARR-PROFILE-01: the refinements the ladder carries on
 * its refusal (`firstCause`). `truncated` is a provider failure the base
 * taxonomy files under `provider`; it is named only when the ladder proved it.
 */
export const NARRATIVE_CARRIED_CAUSES: readonly NarrativeDegradationCause[] = ["truncated"];

/** Every rung of the quality ladder. */
export const NARRATIVE_QUALITY_LADDER: readonly NarrativeQuality[] = [
  "model",
  "stale-model",
  "deterministic",
  "omitted",
];

/** True when the value is one of the named causes. */
export function isNarrativeDegradationCause(value: unknown): value is NarrativeDegradationCause {
  return (
    typeof value === "string" &&
    ((NARRATIVE_DEGRADATION_CAUSES as readonly string[]).includes(value) ||
      (NARRATIVE_CARRIED_CAUSES as readonly string[]).includes(value))
  );
}

/**
 * True when the failure is a BUDGET exhaustion rather than a provider fault.
 * The deadline error is matched by type AND by message: the error crosses the
 * RLM boundary as a plain Error in some paths, and a budget exhaustion must
 * never be reported as a provider outage.
 */
function isBudgetFailure(error: unknown): boolean {
  if (error instanceof NarrativeDeadlineExceededError) return true;
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  if (name === "NarrativeDeadlineExceededError") return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.startsWith("NARRATIVE_DEADLINE_EXCEEDED");
}

/**
 * Classify a degradation into EXACTLY ONE typed cause.
 *
 * The order is the diagnosis order: no model at all beats everything, a
 * reasoning-only answer beats a generic failure, and a budget exhaustion is
 * never a provider fault.
 */
export function classifyDegradation(input: {
  /** Whether a sub-LLM was available for the call. */
  hasModel: boolean;
  /** Whether the answer carried the deliberation instead of prose. */
  reasoningOnly?: boolean;
  /** The failure, when the call failed. */
  error?: unknown;
  /** RF-NARR-CAUSE-02: the FIRST substantive failure's cause carried on the error. */
  carriedCause?: string;
}): NarrativeDegradationCause {
  if (!input.hasModel) return "no-model";
  if (input.carriedCause !== undefined && isNarrativeDegradationCause(input.carriedCause)) {
    return input.carriedCause;
  }
  if (input.reasoningOnly === true) return "reasoning-only";
  if (isBudgetFailure(input.error)) return "budget";
  return "provider";
}

/** Where a section's body came from. */
export function narrativeQuality(input: {
  /** Whether the section is rendered at all. */
  present: boolean;
  /** Whether a model body backs it. */
  llmUsed: boolean;
  /** Whether the body was carried from an earlier turn. */
  stale?: boolean;
}): NarrativeQuality {
  if (!input.present) return "omitted";
  if (!input.llmUsed) return "deterministic";
  return input.stale === true ? "stale-model" : "model";
}

/**
 * Render the typed causes for the [LEARNING] section: one entry per degraded
 * section, so each section names EXACTLY ONE cause.
 */
export function renderDegradationCauses(
  causes: readonly { section: string; cause: NarrativeDegradationCause }[],
): string {
  if (causes.length === 0) return "";
  return `degradation_cause: ${causes.map((c) => `${c.section}=${c.cause}`).join(" · ")}`;
}
