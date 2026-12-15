import { type LocaleId } from "../i18n/index.js";
export declare const CANONICAL_REFLECTION_AXES: readonly ["what", "who", "when", "where", "why", "how", "how_much", "simplify", "prohibition", "reinforcement"];
export type ReflectionAxis = (typeof CANONICAL_REFLECTION_AXES)[number];
/**
 * RF-NARR-SCORE-01: the marker that identifies a HARNESS-synthesized score.
 * A synthesized score is not the model's — it must never reach the learner as
 * a reinforcement signal (the corpus would fill with zeros).
 */
export declare const SYNTHESIZED_REINFORCEMENT_MARKER = "(synthesized by harness";
export declare const SYNTHESIZED_REINFORCEMENT = "(synthesized by harness: sub-LLM omitted the mandatory reinforcement line) [score: +0]";
export declare function parseFindingLine(line: string, resolve: (marker: string) => ReflectionAxis | null): {
    axis: ReflectionAxis;
    marker: string;
    body: string;
} | null;
/** Reset the resolver cache (test isolation). */
/**
 * Normalize a sub-LLM analysis body: dedupe axes (first wins), join wrapped
 * continuation lines into their parent finding, reorder into the canonical
 * 5W2H sequence, renumber sequentially, and guarantee a scored [reinforcement]
 * line in the final position.
 *
 * Marker resolution is locale-aware when `locale` is supplied (the active UI
 * locale). When omitted, the cross-locale fallback registry handles every
 * catalog form (defensive default for backward compatibility).
 *
 * The marker TEXT in the output is preserved verbatim from the input — the
 * normalizer never re-canonicalizes the visible marker. Internal axis keys
 * (dedupe, order, renumber) are always canonical English.
 */
export declare function normalizeReflectionAnalysis(raw: string, locale?: LocaleId): string;
