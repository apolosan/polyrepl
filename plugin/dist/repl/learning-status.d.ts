import { type NarrativeDegradationCause } from "./degradation-cause.js";
/** Location of the status card, relative to the project root (written by the Python side). */
export declare const LEARNING_STATUS_REL: string;
/** Hard budget for the whole section body — the section must never crowd out [STATE]/[INPUT]. */
export declare const LEARNING_BODY_MAX = 320;
/**
 * RF-635: what the section says while the learner is switched off. Language-neutral data plus the
 * exact command that turns it back on, so the state is never mistaken for a broken pipeline.
 */
export declare const LEARNING_OFF_BODY = "off - /polyrepl learning on";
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
    skills?: {
        total?: number;
        healthy?: number;
        reused?: number;
        created?: number;
    };
    last?: {
        status?: string;
        k?: number;
        ms?: number;
    };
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
/** Read the card. Never throws and never fabricates: absent/corrupt/foreign → undefined. */
export declare function readLearningStatus(projectRoot: string): LearningCard | undefined;
/** Render the card as the section body (missing fields degrade to a truthful "nothing yet"). */
export declare function formatLearningBody(card: LearningCard): string;
/**
 * Reads the learner flag and, while active, the status card. The card read is skipped when the flag
 * is off so stale artifacts left on disk by an earlier ON period never enter the envelope while off.
 */
export declare function readLearningState(projectRoot: string): {
    active: boolean;
    card?: LearningCard;
};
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
export declare function learningSectionsFor(opts: {
    active: boolean;
    card?: LearningCard;
    situationBody?: string;
    recommendedActionsBody?: string;
    projectRoot?: string;
    /** RF-NARR-REG (C8): a degraded pipeline is LOUD — the note names the
     *  degradation (narrative budget, situation, reflection off) and is rendered
     *  FIRST, so it survives the body clip. */
    pipelineNote?: string;
    /**
     * RF-NARR-CAUSE-01: the typed cause of each degraded section. The line is
     * rendered FIRST (it is machine-readable and must survive the body clip),
     * and each entry names EXACTLY ONE cause per section.
     */
    degradationCauses?: readonly {
        section: string;
        cause: NarrativeDegradationCause;
    }[];
}): LearningSectionDecision;
/** Convenience wrapper used by the tool wiring — a missing card yields a truthful minimal body. */
export declare function learningBodyFromCard(card: LearningCard | undefined): string;
/**
 * RF-635: pick the section body for the current toggle state. Off wins over the card: a stale card
 * rendered while the learner is off would describe a pipeline that is not running.
 */
export declare function learningBodyFor(active: boolean, card: LearningCard | undefined, projectRoot?: string): string;
