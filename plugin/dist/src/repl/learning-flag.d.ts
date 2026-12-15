/** Reserved key inside `.agent/polyrepl-state.json`. */
export declare const LEARNING_ACTIVE_KEY = "__polyrepl_learning_active__";
/** State file shared by the language hint, the tool-active flag and this one. */
export type LearningToggle = {
    kind: "learning";
    state: "on" | "off" | "status" | "invalid";
} | {
    kind: "learning";
    state: "top-k";
    value: number;
} | {
    kind: "learning";
    state: "min-samples";
    value: number;
} | {
    kind: "learning";
    state: "mode";
    mode: "knn" | "xmeans";
} | {
    kind: "learning";
    state: "weights";
    weights: OverallWeights;
} | {
    kind: "none";
};
/**
 * Pure router for the `learning` subdomain: `on`, `off`, bare (=status) and everything else that
 * starts with `learning` is reported as invalid — never silently toggled. Any other subdomain
 * (lua/python/builtin/extension/caps/learn/…) returns `none` so the existing paths are untouched.
 */
export declare function parseLearningToggle(raw: string | undefined): LearningToggle;
/** Persist the flag, preserving every other key. Errors are visible (RF-188 contract). */
export declare function rememberLearningActive(active: boolean, projectRoot?: string): void;
/**
 * Read the flag. RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped default is
 * now **ON** — the unsupervised learner is the product's default mode and the operator
 * turns it OFF explicitly. An absent file or an absent key therefore means ON. A CORRUPT
 * file still fails CLOSED to OFF with a visible warning: a broken state file must not
 * silently start a Python worker and a 200 MB corpus write on every turn.
 */
export declare function recallLearningActive(projectRoot?: string): boolean;
/** Reserved key inside `.agent/polyrepl-state.json` (read by the Python recommender too). */
export declare const TOP_K_KEY = "__polyrepl_learning_top_k__";
export declare const MIN_SAMPLES_KEY = "__polyrepl_learning_min_samples__";
export declare const TOP_K_DEFAULT = 3;
export declare const TOP_K_MIN = 1;
export declare const TOP_K_MAX = 7;
export declare const MIN_SAMPLES_DEFAULT = 20;
export declare const MIN_SAMPLES_MIN = 5;
export declare const MIN_SAMPLES_MAX = 500;
/** Clamp a raw top-K to [1, 7]; unparsable input falls back to the default (RF-2007). */
export declare function clampTopK(value: unknown): number;
/** Clamp a raw min-samples floor to [5, 500]; unparsable input falls back to the default (RF-2005). */
export declare function clampMinSamples(value: unknown): number;
/** Resolved top-K for this project: persisted knob > default 3, always clamped (RF-2007). */
export declare function recallLearningTopK(projectRoot?: string): number;
/** Resolved min-samples floor for this project: persisted knob > default 20, always clamped. */
export declare function recallLearningMinSamples(projectRoot?: string): number;
/** RF-785: canonical learner ranker mode knob (knn | xmeans; the TS default is knn, RF-NARR-REG §5.5). */
export declare const LEARNING_MODE_KEY = "__polyrepl_learning_mode__";
export type LearningMode = "knn" | "xmeans";
/** Resolved ranker mode for this project: persisted knob > default `knn` (RF-NARR-REG §5.5). */
export declare function recallLearningMode(projectRoot?: string): LearningMode;
/** Persist the ranker mode with the RF-634 merge discipline (sibling keys preserved). */
export declare function rememberLearningMode(mode: LearningMode, projectRoot?: string): LearningMode;
/** RF-OS-25: Overall Score weights (score, throughput, similarity); equal by default (no a-priori preference). */
export declare const OS_WEIGHTS_KEY = "__polyrepl_learning_os_weights__";
export interface OverallWeights {
    score: number;
    throughput: number;
    similarity: number;
}
export declare const OS_WEIGHTS_DEFAULT: Readonly<OverallWeights>;
/** Three finite non-negative weights with a positive sum, else undefined (callers fall back to the default). */
export declare function normalizeWeights(raw: unknown): OverallWeights | undefined;
/** RF-OS-25: persisted weights > equal defaults (absent or corrupt values never apply). */
export declare function recallLearningWeights(projectRoot?: string): OverallWeights;
/** Persist the weights with the RF-634 merge discipline; invalid input persists the defaults. */
export declare function rememberLearningWeights(weights: OverallWeights, projectRoot?: string): OverallWeights;
/** Persist one learner knob, preserving every sibling key (the RF-634 merge discipline shared with
 * the language hint, the tool flag and the learner flag).
 */
export declare function rememberLearningKnob(key: string, value: number, projectRoot?: string): number;
/** Persist __polyrepl_learning_min_samples__ to polyrepl-state.json (T-flag-01). */
export declare function setMinSamples(value: number): void;
/** Read __polyrepl_learning_min_samples__ with default 20 (T-flag-01). */
export declare function getMinSamples(): number;
