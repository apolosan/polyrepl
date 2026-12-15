import { type ProviderCallUsage } from "../rlm/backend.js";
/** The probe writes here — NEVER under .agent/learning (the pair index). */
export declare const NARRATIVE_PROBE_DIR = ".agent/probe";
/** The provider request shape of one probe cell. */
export interface ProbeRequestShape {
    maxTokens: number;
    thinkingBudgetTokens?: number;
    reasoningEffort?: string;
    noThinking?: boolean;
}
/** Which prompt set a cell uses: the 2-token floor control or the narrative set. */
export type ProbePromptMode = "short" | "narrative";
/** One cell of the matrix. */
export interface NarrativeProbeCell {
    id: string;
    label: string;
    request: ProbeRequestShape;
    /** How many consecutive times the cell runs. */
    repeat: number;
    promptMode: ProbePromptMode;
    /** P6 runs against the cheapest registered model instead of the active one. */
    useCheapestModel?: boolean;
}
/**
 * The matrix, fixed before the run (docs/TIMEOUT_PLAN.md §6).
 *
 *   P1  today's request (bounded thinking)      — is the ceiling honoured?
 *   P2  reasoning disabled                      — latency and prose without reasoning
 *   P3  legacy shape (no thinking keys)         — the control baseline
 *   P4  2-token prompt, P2 shape                — the provider floor (warm vs cold)
 *   P5  768-token prompt, P2 shape              — the effective prose rate
 *   P6  P5 against the cheapest registered model — does a cheaper model exist?
 *   P7  today's request, rotated prompts x N    — the per-phase p95 (rung 1 evidence)
 *   P8  the rung-2 shape, rotated prompts x N   — what rung 2 buys and costs
 */
export declare function buildNarrativeProbeMatrix(opts?: {
    repeat?: number;
}): NarrativeProbeCell[];
/** What one probe call observed. */
export interface ProbeCallOutcome {
    ok: boolean;
    latencyMs: number;
    stopReason?: string;
    usage?: ProviderCallUsage;
    /** True when the answer carried the reasoning instead of prose. */
    reasoningOnly?: boolean;
    textChars?: number;
    error?: string;
}
/** The seam: the production code path supplies this; tests supply a fake. */
export type NarrativeProbeCall = (cell: NarrativeProbeCell, prompt: string, run: number, model: unknown) => Promise<ProbeCallOutcome>;
/** The measurement of one cell. */
export interface NarrativeProbeCellReport {
    id: string;
    label: string;
    repeat: number;
    promptMode: ProbePromptMode;
    latenciesMs: number[];
    p50Ms: number;
    p95Ms: number;
    stopReasons: string[];
    usage?: ProviderCallUsage;
    reasoningOnlyCount: number;
    proseCount: number;
    errors: string[];
    useCheapestModel: boolean;
}
/** The whole measurement. */
export interface NarrativeProbeReport {
    ts: string;
    activeModel?: string;
    cheapestModel?: string;
    /** Where the narrative prompts came from (real source files or a filler). */
    promptSource?: string;
    cells: NarrativeProbeCellReport[];
    decision: NarrativeProbeDecision;
}
/**
 * Run the matrix once. A failing cell is RECORDED and the matrix CONTINUES:
 * a probe that dies on the first provider hiccup measures nothing.
 */
export declare function runNarrativeProbe(opts: {
    call: NarrativeProbeCall;
    matrix?: NarrativeProbeCell[];
    prompts: {
        short: string;
        narrative: string[];
    };
    activeModel?: string;
    cheapestModel?: string;
    /** The models the cells run against (P6 uses the cheapest one). */
    models?: {
        active?: unknown;
        cheapest?: unknown;
    };
    promptSource?: string;
    now?: () => number;
}): Promise<NarrativeProbeReport>;
/** The verdict of a probe run. */
export interface NarrativeProbeDecision {
    /** "justified" = option A (reasoning off) is supported by the measurement. */
    optionA: "justified" | "dropped" | "inconclusive";
    /** True when a cheaper registered model exists (option G). */
    optionG: boolean;
    rationale: string;
}
/**
 * The decision rule, fixed BEFORE the run (docs/TIMEOUT_PLAN.md §6):
 *
 *   P2 much faster than P1 AND P2 returns prose  => option A justified;
 *   P1 and P2 equally slow                         => option A dropped (pivot);
 *   a cheaper model exists                         => option G preferred.
 *
 * "Much faster" is pinned here as a 2x ratio on the p50 — a threshold that
 * cannot be re-tuned after seeing the numbers.
 */
export declare function decideNarrativeProbe(report: {
    cells: NarrativeProbeCellReport[];
    activeModel?: string;
    cheapestModel?: string;
}): NarrativeProbeDecision;
/** A registry entry, reduced to what the price ranking needs. */
export interface ProbeModelEntry {
    id: string;
    provider?: string;
    price?: {
        input?: number;
        output?: number;
    };
}
/** The registry key of a model object ({ id, provider }). */
export declare function modelKeyOf(model: {
    id?: string;
    provider?: string;
} | undefined): string | undefined;
/**
 * The cheapest model that is CHEAPER THAN THE ACTIVE ONE.
 * An unpriced catalogue yields no ranking: without a price there is no
 * "cheapest", and guessing would make the decision rule meaningless.
 */
export declare function cheapestModelId(models: readonly ProbeModelEntry[], activeModelId?: string): string | undefined;
/**
 * Write the report OUTSIDE the learning lane. Returns the absolute path.
 * The filename is the ISO timestamp, so consecutive probes never collide.
 */
export declare function writeNarrativeProbeReport(projectRoot: string, report: NarrativeProbeReport, now?: () => number): string;
/** The structural subset of the host registry the probe needs. */
export interface ProbeRegistryLike {
    complete(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
}
/** The prompt set the cells run against. */
export interface ProbePromptSet {
    /** The 2-token control (the provider floor, P4). */
    short: string;
    /** The narrative-size prompts, rotated across the repeats (P5..P8). */
    narrative: string[];
    /** Where the narrative prompts came from — the report carries it. */
    source: "source-files" | "synthetic";
}
/**
 * The narrative prompt set: real project sources at the measured narrative
 * size (~768 tokens), one per distinct file. A project with no readable
 * sources falls back to a deterministic filler of the SAME size, and the
 * report says which one it used — a probe must never pretend its prompt was
 * realistic when it was not.
 */
export declare function buildProbePrompts(projectRoot: string, opts?: {
    count?: number;
    tokens?: number;
}): ProbePromptSet;
/**
 * Run the matrix against the HOST registry — the production provider path.
 * The active model answers every cell but P6, which asks the cheapest
 * registered model.
 */
export declare function runHostNarrativeProbe(opts: {
    registry: ProbeRegistryLike;
    model: unknown;
    cheapestModel?: unknown;
    activeModelId?: string;
    cheapestModelId?: string;
    prompts: ProbePromptSet;
    matrix?: NarrativeProbeCell[];
    now?: () => number;
}): Promise<NarrativeProbeReport>;
