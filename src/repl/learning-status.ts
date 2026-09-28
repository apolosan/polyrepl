/**
 * RF-614..RF-617 + RF-740..743 + RNF-740..742: [LEARNING] envelope section —
 * the agent's standing window into the UNSUPERVISED learner.
 *
 * Brief but elucidative, in one glance: how many turns were sampled, whether the
 * non-negotiable MIN_PATTERN_SAMPLES gate is open, how many behaviors were found, which
 * generalized behaviors already exist (the reuse surface the agent can call with
 * helpers.skills.run) and what the learner proposes right now.
 *
 * The section is DATA, never prose: ASCII only (envelope-bound text must never carry
 * U+2028/U+2029), no paths, no raw script. It is additive by construction — no card means no
 * section, so the canonical envelope order is untouched until the learner has something to say.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { buildLearningV3Lines } from "./learning-v3.js";

/** Location of the status card, relative to the project root (written by the Python side). */
export const LEARNING_STATUS_REL = path.join(".agent", "learning", "status.json");
/** Hard budget for the whole section body — the section must never crowd out [STATE]/[INPUT]. */
export const LEARNING_BODY_MAX = 320;
/**
 * RF-635: what the section says while the learner is switched off. Language-neutral data plus the
 * exact command that turns it back on, so the state is never mistaken for a broken pipeline.
 */
export const LEARNING_OFF_BODY = "off - /polyrepl learning on";

export interface LearningTopSkill {
  slug?: string;
  params?: string[];
  support_runs?: number;
  promoted?: number;
}

export interface LearningProposal {
  sig?: string;
  label?: string;
}

export interface LearningCard {
  v?: number;
  ts?: string;
  turns?: number;
  min_samples?: number;
  detection?: string;
  clusters?: number;
  candidates?: number;
  skills?: { total?: number; healthy?: number; reused?: number; created?: number };
  last?: { status?: string; k?: number; ms?: number };
  top?: LearningTopSkill[];
  proactive?: LearningProposal[];
  /**
   * RF-740 (P-14): count of `runs.status='aborted'` rows within the last 24 h. Written by the
   * Python consolidate pipeline. Absent / 0 ⇒ the section does NOT render a degraded-mode line,
   * so a quiet pipeline never produces a false alarm.
   */
  aborted_runs_24h?: number;
  /**
   * RF-GATE-DIAGNOSIS (2026-09-20, audit F-02/F-07): {gate: count} over the clusters this run
   * REFUSED. `candidates=0` had four distinct causes and the section rendered all four the same, so
   * the operator could not tell a broken corpus from one blocked gate. The named cause is computed
   * by `learning.clusters.candidate_verdict` and persisted by the pipeline.
   */
  blocked_by_gate?: Record<string, number>;
  /**
   * RF-GATE-DIAGNOSIS: the refused clusters CLOSEST to passing, nearest first, with the margin that
   * would have to close. Ranked by the Python side; rendered bounded here.
   */
  near_misses?: Array<{
    gate?: string;
    gap?: number;
    value?: number;
    threshold?: number;
    size?: number;
    label?: string;
  }>;
}

/** RF-GATE-DIAGNOSIS: the shortlist is bounded — the envelope is charged per byte. */
const NEAR_MISS_MAX = 5;

function ascii(value: unknown, limit: number): string {
  return String(value ?? "")
    .replace(/[^\x20-\x7e]/g, "")
    .slice(0, limit);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Read the card. Never throws and never fabricates: absent/corrupt/foreign → undefined. */
export function readLearningStatus(projectRoot: string): LearningCard | undefined {
  try {
    const parsed: unknown = JSON.parse(
      fs.readFileSync(path.join(projectRoot, LEARNING_STATUS_REL), "utf8"),
    );
    return parsed && typeof parsed === "object" ? (parsed as LearningCard) : undefined;
  } catch {
    return undefined;
  }
}

function clip(lines: string[]): string {
  // The head line is mandatory and always survives: "is detection open?" must be answerable even
  // when a project accumulates hundreds of behaviors. Extra lines are dropped first, then clipped.
  let out = lines[0] ?? "";
  for (const line of lines.slice(1)) {
    if (out.length + 1 + line.length <= LEARNING_BODY_MAX) {
      out += `\n${line}`;
      continue;
    }
    const room = LEARNING_BODY_MAX - out.length - 1;
    if (room > 8) out += `\n${line.slice(0, room)}`;
  }
  return out;
}

/** Render the card as the section body (missing fields degrade to a truthful "nothing yet"). */
export function formatLearningBody(card: LearningCard): string {
  const turns = num(card.turns);
  const minSamples = num(card.min_samples, 20) || 20;
  const detection =
    typeof card.detection === "string" && card.detection
      ? ascii(card.detection, 12)
      : turns >= minSamples
        ? "open"
        : "waiting";
  const skills = card.skills ?? {};
  const last = card.last ?? {};
  const lines = [
    [
      `turns=${turns}/${minSamples}`,
      `detection=${detection}`,
      `clusters=${num(card.clusters)}`,
      `candidates=${num(card.candidates)}`,
      `skills=${num(skills.total)}(healthy ${num(skills.healthy)} reused ${num(skills.reused)} created ${num(skills.created)})`,
      `last=${ascii(last.status ?? "unknown", 24) || "unknown"} k=${num(last.k)} ${num(last.ms)}ms`,
    ].join(" "),
  ];
  // P-14 (RF-740/RF-741/RNF-742): render the degraded-mode line BEFORE the (potentially huge)
  // top row so clip() preserves it under heavy top[] load. Absent/0 ⇒ no line.
  const abortedRuns = num(card.aborted_runs_24h);
  if (abortedRuns > 0) {
    lines.push(`aborted=${abortedRuns} in last 24h`);
  }
  // RF-GATE-DIAGNOSIS (audit F-07): the named cause and the closest miss are rendered BEFORE the
  // (potentially huge) top row, so clip() preserves them under load — the same ordering rule the
  // degraded-mode line already follows (P-14). An empty diagnosis renders NOTHING: a run that
  // promoted must never report a blocker it did not have.
  const blocked = card.blocked_by_gate;
  if (blocked && typeof blocked === "object") {
    const entries = Object.entries(blocked)
      .map(([gate, count]) => [ascii(gate, 24), num(count)] as [string, number])
      .filter(([gate, count]) => gate && count > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (entries.length) {
      const total = entries.reduce((sum, [, count]) => sum + count, 0);
      // `by=<gate>` names the cause; the count leads when more than one gate fired, so the
      // operator sees both the total and WHICH gate, in the order that matters most.
      const names = entries.map(([gate, count]) => (entries.length > 1 ? `${gate}x${count}` : gate));
      lines.push(`blocked=${total} by=${names.join(",")}`);
    }
  }
  const misses = (card.near_misses ?? []).filter((m) => m && typeof m === "object");
  if (misses.length) {
    const rendered = misses
      .slice(0, NEAR_MISS_MAX)
      .map((m) => {
        const gate = ascii(m.gate ?? "?", 24);
        const gap = num(m.gap);
        return `${gate}/gap=${gap.toFixed(3)}`;
      })
      .join(" ");
    lines.push(`near=${rendered}`);
  }
  const top = (card.top ?? []).filter((skill) => ascii(skill?.slug, 1));
  if (top.length) {
    const rendered = top
      .map((skill) => {
        const params = (skill.params ?? []).map((p) => ascii(p, 24)).filter(Boolean);
        const call = params.length ? `(${params.join(",")})` : "()";
        return `${ascii(skill.slug, 48)}${call}x${num(skill.support_runs)}${num(skill.promoted) ? "+" : ""}`;
      })
      .join(" ");
    lines.push(`top: ${rendered}`);
  }
  const proposals = (card.proactive ?? []).filter((p) => p && (p.label || p.sig));
  if (proposals.length) {
    lines.push(`proactive: ${proposals.map((p) => ascii(p.label || p.sig, 48)).join(" ")}`);
  }
  return clip(lines);
}


import { recallLearningActive } from "./learning-flag.js";

// --- RF-2014 / RNF-2010: single decision point for learning-owned envelope sections -----------
//
// RF-2014: the [SITUATION] (RF-2003), [RECOMMENDED_ACTIONS] (RF-2008) and [LEARNING] (RF-614..617)
// sections exist ONLY while the learner flag is ON; a stale card on disk MUST NOT surface while off.
// RNF-2010: the decision lives in one pure function and the tool wiring performs NO independent
// visibility logic.

/**
 * Reads the learner flag and, while active, the status card. The card read is skipped when the flag
 * is off so stale artifacts left on disk by an earlier ON period never enter the envelope while off.
 */
export function readLearningState(projectRoot: string): { active: boolean; card?: LearningCard } {
  const active = recallLearningActive(projectRoot);
  return { active, ...(active ? { card: readLearningStatus(projectRoot) } : {}) };
}

/** Decision result for the learning-owned envelope fields. Undefined fields are not rendered. */
export interface LearningSectionDecision {
  learning?: string;
  situation?: string;
  recommendedActions?: string;
}

/**
 * RF-2014 / RNF-2010: pure decision for the learning-owned envelope sections.
 *  - active === false ⇒ every field is undefined (no section rendered) and the caller MUST skip
 *    capture, processing and persistence — the flag is the single source of visibility.
 *  - active === true ⇒ SITUATION and RECOMMENDED_ACTIONS pass through verbatim (with empty/whitespace
 *    bodies suppressed, RNF-2007 analogue); LEARNING is rendered only when a status card exists
 *    (RF-616 — a project that has never consolidated an insight sees no new section at all).
 */
export function learningSectionsFor(opts: {
  active: boolean;
  card?: LearningCard;
  situationBody?: string;
  recommendedActionsBody?: string;
  projectRoot?: string;
}): LearningSectionDecision {
  if (!opts.active) return {};
  const out: LearningSectionDecision = {};
  if (opts.card) out.learning = learningBodyFor(true, opts.card, opts.projectRoot);
  if (opts.situationBody) out.situation = opts.situationBody;
  if (opts.recommendedActionsBody) out.recommendedActions = opts.recommendedActionsBody;
  return out;
}

/** Convenience wrapper used by the tool wiring — a missing card yields a truthful minimal body. */
export function learningBodyFromCard(card: LearningCard | undefined): string {
  return formatLearningBody(card ?? {});
}


/**
 * RF-635: pick the section body for the current toggle state. Off wins over the card: a stale card
 * rendered while the learner is off would describe a pipeline that is not running.
 */
export function learningBodyFor(active: boolean, card: LearningCard | undefined, projectRoot?: string): string {
  if (!active) return LEARNING_OFF_BODY;
  const base = learningBodyFromCard(card);
  // RF-2001/RF-2002/RF-2005: the v3 counters (universes, pairs, clusters, top-K, floor) are DATA
  // published by the Python learner in `v3_status.json`; they extend the same body and obey the same
  // LEARNING_BODY_MAX budget (clip() drops what does not fit).
  const v3 = projectRoot ? v3Lines(projectRoot) : [];
  return v3.length === 0 ? base : clip([base, ...v3]);
}

/** RF-2001/RF-2002: the v3 counters published by the Python learner (no static cycle: the v3
 * renderer depends on i18n only, never on this module). */
function v3Lines(projectRoot: string): string[] {
  try {
    return buildLearningV3Lines(projectRoot);
  } catch {
    return [];
  }
}
