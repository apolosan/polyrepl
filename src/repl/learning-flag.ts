/**
 * RF-630/633/634/636 + RNF-631: the `/polyrepl learning on|off` toggle.
 *
 * The unsupervised learner is OFF by default (RF-636, AMENDED 2026-09-19 by explicit user
 * instruction: `/polyrepl learning off` is the shipped default) and the user may opt in at any
 * moment with `/polyrepl learning on`.
 * The choice is persisted in `.agent/polyrepl-state.json` — the SAME file that holds the language
 * hint (RF-184) and the polyrepl tool-active flag (RF-189) — and every write merges, so toggling
 * never clobbers the other keys (RF-634).
 *
 * There is deliberately NO in-memory cache: the file is the single source of truth, which is what
 * makes the toggle take effect on the VERY NEXT polyrepl invocation, in this process and in any
 * other (RF-631/RNF-631). A read failure fails CLOSED to the documented default (OFF) so a corrupted
 * state file can never silently ENABLE the learner (RF-636 amended).
 */
import { readStateFile, writeStatePatch } from "./state-file.js";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const LEARNING_ACTIVE_KEY = "__polyrepl_learning_active__";
/** State file shared by the language hint, the tool-active flag and this one. */

export type LearningToggle =
  | { kind: "learning"; state: "on" | "off" | "status" | "invalid" }
  // RF-2005/RF-2007: parametrizable knobs — `/polyrepl learning top-k <N>` / `min-samples <N>`.
  | { kind: "learning"; state: "top-k"; value: number }
  | { kind: "learning"; state: "min-samples"; value: number }
  // RF-785: ranker mode knob — `/polyrepl learning mode knn|xmeans`.
  | { kind: "learning"; state: "mode"; mode: "knn" | "xmeans" }
  // RF-OS-25: Overall Score weights — `/polyrepl learning weights <score> <throughput> <similarity>`.
  | { kind: "learning"; state: "weights"; weights: OverallWeights }
  | { kind: "none" };

/**
 * Pure router for the `learning` subdomain: `on`, `off`, bare (=status) and everything else that
 * starts with `learning` is reported as invalid — never silently toggled. Any other subdomain
 * (lua/python/builtin/extension/caps/learn/…) returns `none` so the existing paths are untouched.
 */
export function parseLearningToggle(raw: string | undefined): LearningToggle {
  const tokens = (raw ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens[0]?.toLowerCase() !== "learning") return { kind: "none" };
  if (tokens.length === 1) return { kind: "learning", state: "status" };
  if (tokens.length === 2) {
    const verb = tokens[1]!.toLowerCase();
    if (verb === "on") return { kind: "learning", state: "on" };
    if (verb === "off") return { kind: "learning", state: "off" };
  }
  if (tokens.length === 5 && tokens[1]!.toLowerCase() === "weights") {
    const [score, throughput, similarity] = tokens.slice(2).map(Number);
    const weights = normalizeWeights({ score, throughput, similarity });
    if (weights) return { kind: "learning", state: "weights", weights };
  }
  if (tokens.length === 3) {
    const knob = tokens[1]!.toLowerCase();
    const raw = tokens[2]!;
    if (knob === "top-k" || knob === "topk" || knob === "top_k") {
      const value = Number.parseInt(raw, 10);
      if (Number.isInteger(value) && String(value) === raw.trim()) {
        return { kind: "learning", state: "top-k", value };
      }
    }
    if (knob === "min-samples" || knob === "minsamples" || knob === "min_samples") {
      const value = Number.parseInt(raw, 10);
      if (Number.isInteger(value) && String(value) === raw.trim()) {
        return { kind: "learning", state: "min-samples", value };
      }
    }
    if (knob === "mode") {
      // RF-785: canonical ids knn|xmeans; the `x-means` spelling normalizes (no hyphen).
      const norm = raw.trim().toLowerCase().replace(/-/g, "");
      if (norm === "knn" || norm === "xmeans") {
        return { kind: "learning", state: "mode", mode: norm };
      }
    }
  }
  return { kind: "learning", state: "invalid" };
}

/** Persist the flag, preserving every other key. Errors are visible (RF-188 contract). */
export function rememberLearningActive(active: boolean, projectRoot?: string): void {
  writeStatePatch(projectRoot, { [LEARNING_ACTIVE_KEY]: active }, `learning active state "${active}"`);
}

/**
 * Read the flag. RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped default is
 * now **ON** — the unsupervised learner is the product's default mode and the operator
 * turns it OFF explicitly. An absent file or an absent key therefore means ON. A CORRUPT
 * file still fails CLOSED to OFF with a visible warning: a broken state file must not
 * silently start a Python worker and a 200 MB corpus write on every turn.
 */
export function recallLearningActive(projectRoot?: string): boolean {
  const read = readStateFile(projectRoot);
  // Missing file / absent key -> ON. CORRUPT file -> OFF (fail CLOSED, warning already
  // emitted by the seam): a broken state file must not start a Python worker and a
  // 200 MB corpus write on every turn.
  if (read.status === "corrupt") return false;
  return read.state[LEARNING_ACTIVE_KEY] !== false;
}


// ============================================================================
// RF-2005 / RF-2007: parametrizable learner knobs (top-K, min-samples)
// ============================================================================
/** Reserved key inside `.agent/polyrepl-state.json` (read by the Python recommender too). */
export const TOP_K_KEY = "__polyrepl_learning_top_k__";
export const MIN_SAMPLES_KEY = "__polyrepl_learning_min_samples__";
export const TOP_K_DEFAULT = 3;
export const TOP_K_MIN = 1;
export const TOP_K_MAX = 7;
export const MIN_SAMPLES_DEFAULT = 20;
export const MIN_SAMPLES_MIN = 5;
export const MIN_SAMPLES_MAX = 500;
function clampInt(value: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.trunc(n)));
}

/** Clamp a raw top-K to [1, 7]; unparsable input falls back to the default (RF-2007). */
export function clampTopK(value: unknown): number {
  return clampInt(value, TOP_K_MIN, TOP_K_MAX, TOP_K_DEFAULT);
}

/** Clamp a raw min-samples floor to [5, 500]; unparsable input falls back to the default (RF-2005). */
export function clampMinSamples(value: unknown): number {
  return clampInt(value, MIN_SAMPLES_MIN, MIN_SAMPLES_MAX, MIN_SAMPLES_DEFAULT);
}

function readState(root: string): Record<string, unknown> {
  return readStateFile(root).state;
}

/** Resolved top-K for this project: persisted knob > default 3, always clamped (RF-2007). */
export function recallLearningTopK(projectRoot?: string): number {
  const root = projectRoot ?? process.cwd();
  return clampTopK(readState(root)[TOP_K_KEY]);
}

/** Resolved min-samples floor for this project: persisted knob > default 20, always clamped. */
export function recallLearningMinSamples(projectRoot?: string): number {
  const root = projectRoot ?? process.cwd();
  return clampMinSamples(readState(root)[MIN_SAMPLES_KEY]);
}

/** RF-785: canonical learner ranker mode knob (knn | xmeans; the TS default is knn, RF-NARR-REG §5.5). */
export const LEARNING_MODE_KEY = "__polyrepl_learning_mode__";
export type LearningMode = "knn" | "xmeans";

/** Resolved ranker mode for this project: persisted knob > default `knn` (RF-NARR-REG §5.5). */
export function recallLearningMode(projectRoot?: string): LearningMode {
  const raw = readState(projectRoot ?? process.cwd())[LEARNING_MODE_KEY];
  const norm = typeof raw === "string" ? raw.trim().toLowerCase().replace(/-/g, "") : "";
  return norm === "knn" || norm === "xmeans" ? norm : "knn";
}

/** Persist the ranker mode with the RF-634 merge discipline (sibling keys preserved). */
export function rememberLearningMode(mode: LearningMode, projectRoot?: string): LearningMode {
  writeStatePatch(projectRoot, { [LEARNING_MODE_KEY]: mode }, `learner mode "${mode}"`);
  return mode;
}

/** RF-OS-25: Overall Score weights (score, throughput, similarity); equal by default (no a-priori preference). */
export const OS_WEIGHTS_KEY = "__polyrepl_learning_os_weights__";
export interface OverallWeights { score: number; throughput: number; similarity: number }
export const OS_WEIGHTS_DEFAULT: Readonly<OverallWeights> = Object.freeze({ score: 1, throughput: 1, similarity: 1 });

/** Three finite non-negative weights with a positive sum, else undefined (callers fall back to the default). */
export function normalizeWeights(raw: unknown): OverallWeights | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const vals = [r.score, r.throughput, r.similarity];
  if (!vals.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return undefined;
  const [score, throughput, similarity] = vals as [number, number, number];
  return score + throughput + similarity > 0 ? { score, throughput, similarity } : undefined;
}

/** RF-OS-25: persisted weights > equal defaults (absent or corrupt values never apply). */
export function recallLearningWeights(projectRoot?: string): OverallWeights {
  return normalizeWeights(readState(projectRoot ?? process.cwd())[OS_WEIGHTS_KEY]) ?? { ...OS_WEIGHTS_DEFAULT };
}

/** Persist the weights with the RF-634 merge discipline; invalid input persists the defaults. */
export function rememberLearningWeights(weights: OverallWeights, projectRoot?: string): OverallWeights {
  const applied = normalizeWeights(weights) ?? { ...OS_WEIGHTS_DEFAULT };
  writeStatePatch(projectRoot, { [OS_WEIGHTS_KEY]: applied }, "learner Overall Score weights");
  return applied;
}

/** Persist one learner knob, preserving every sibling key (the RF-634 merge discipline shared with
 * the language hint, the tool flag and the learner flag).
 */
export function rememberLearningKnob(key: string, value: number, projectRoot?: string): number {
  const clamped = key === TOP_K_KEY ? clampTopK(value) : clampMinSamples(value);
  writeStatePatch(projectRoot, { [key]: clamped }, `learner knob "${key}"`);
  return clamped;
}

/** Persist __polyrepl_learning_min_samples__ to polyrepl-state.json (T-flag-01). */
export function setMinSamples(value: number): void {
  const n = Math.max(5, Math.min(500, Math.floor(Number(value) || 20)));
  writeStatePatch(undefined, { [MIN_SAMPLES_KEY]: n }, `min-samples "${n}"`);
}

/** Read __polyrepl_learning_min_samples__ with default 20 (T-flag-01). */
export function getMinSamples(): number {
  const n = Number(readStateFile(process.cwd()).state[MIN_SAMPLES_KEY]);
  return Number.isFinite(n) && n >= MIN_SAMPLES_MIN && n <= MIN_SAMPLES_MAX ? n : MIN_SAMPLES_DEFAULT;
}
