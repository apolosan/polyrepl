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
import * as fs from "node:fs";
import * as path from "node:path";

/** Reserved key inside `.agent/polyrepl-state.json`. */
export const LEARNING_ACTIVE_KEY = "__polyrepl_learning_active__";
/** State file shared by the language hint, the tool-active flag and this one. */
export const LEARNING_STATE_FILE = "polyrepl-state.json";

export type LearningToggle =
  | { kind: "learning"; state: "on" | "off" | "status" | "invalid" }
  // RF-2005/RF-2007: parametrizable knobs — `/polyrepl learning top-k <N>` / `min-samples <N>`.
  | { kind: "learning"; state: "top-k"; value: number }
  | { kind: "learning"; state: "min-samples"; value: number }
  // RF-785: ranker mode knob — `/polyrepl learning mode knn|xmeans`.
  | { kind: "learning"; state: "mode"; mode: "knn" | "xmeans" }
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
  try {
    const root = projectRoot ?? process.cwd();
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    const statePath = path.join(dir, LEARNING_STATE_FILE);
    let existing: Record<string, unknown> = {};
    if (fs.existsSync(statePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>;
      } catch (parseErr) {
        // RF-188: surface parse errors so a corrupt state file is visible.
        console.warn("polyrepl: polyrepl-state.json is corrupt; starting fresh", parseErr);
      }
    }
    existing[LEARNING_ACTIVE_KEY] = active;
    fs.writeFileSync(statePath, JSON.stringify(existing));
  } catch (e) {
    // RF-188: persistence errors MUST be visible (no silent swallow).
    console.warn(`polyrepl: failed to persist learning active state "${active}"`, e);
  }
}

/**
 * Read the flag. RF-NARR-REG (§5.5 of docs/REGRESSION_FIX.md): the shipped default is
 * now **ON** — the unsupervised learner is the product's default mode and the operator
 * turns it OFF explicitly. An absent file or an absent key therefore means ON. A CORRUPT
 * file still fails CLOSED to OFF with a visible warning: a broken state file must not
 * silently start a Python worker and a 200 MB corpus write on every turn.
 */
export function recallLearningActive(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", LEARNING_STATE_FILE);
    if (!fs.existsSync(p)) return true;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    return data[LEARNING_ACTIVE_KEY] !== false;
  } catch (e) {
    // RF-188: read errors MUST be visible (no silent swallow) — and they fail CLOSED to
    // OFF, so a corrupt state file can never silently ENABLE the learner.
    console.warn("polyrepl: failed to read learning active state", e);
    return false;
  }
}


// ============================================================================
// RF-2005 / RF-2007: parametrizable learner knobs (top-K, min-samples)
// ============================================================================
/** Reserved key inside `.agent/polyrepl-state.json` (read by the Python recommender too). */
export const TOP_K_KEY = "__polyrepl_learning_top_k__";
export const MIN_SAMPLES_KEY = "__polyrepl_learning_min_samples__";
export const BODIES_ENABLED_KEY = "__polyrepl_bodies_enabled__";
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
  try {
    const p = path.join(root, ".agent", LEARNING_STATE_FILE);
    if (!fs.existsSync(p)) return {};
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as unknown;
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  } catch (e) {
    console.warn("polyrepl: failed to read learner knobs", e);
    return {};
  }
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

/** MIN-7 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: feature flag for the v3 L1 storage layer (bodies).
 * Default false; when true, the TS renderer applies framing templates to RECOMMENDED_ACTIONS.
 */
export function recallLearningBodiesEnabled(projectRoot?: string): boolean {
  const root = projectRoot ?? process.cwd();
  const st = readState(root);
  return st[BODIES_ENABLED_KEY] === true;
}

/** RF-785: canonical learner ranker mode knob (knn | xmeans, default xmeans). */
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
  const root = projectRoot ?? process.cwd();
  const dir = path.join(root, ".agent");
  const statePath = path.join(dir, LEARNING_STATE_FILE);
  const merged = { ...readState(root), [LEARNING_MODE_KEY]: mode };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged));
    fs.renameSync(tmp, statePath);
  } catch (e) {
    console.warn(`polyrepl: failed to persist learner mode "${mode}"`, e);
  }
  return mode;
}

/** Persist one learner knob, preserving every sibling key (the RF-634 merge discipline shared with
 * the language hint, the tool flag and the learner flag).
 */
export function rememberLearningKnob(key: string, value: number, projectRoot?: string): number {
  const root = projectRoot ?? process.cwd();
  const clamped = key === TOP_K_KEY ? clampTopK(value) : clampMinSamples(value);
  const dir = path.join(root, ".agent");
  const statePath = path.join(dir, LEARNING_STATE_FILE);
  const merged = { ...readState(root), [key]: clamped };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged));
    fs.renameSync(tmp, statePath);
  } catch (e) {
    console.warn(`polyrepl: failed to persist learner knob "${key}"`, e);
  }
  return clamped;
}

/** Persist __polyrepl_learning_min_samples__ to polyrepl-state.json (T-flag-01). */
export function setMinSamples(value: number): void {
  const n = Math.max(5, Math.min(500, Math.floor(Number(value) || 20)));
  const root = process.cwd();
  const p = path.join(root, ".agent", LEARNING_STATE_FILE);
  let st: Record<string, unknown> = {};
  try {
    st = JSON.parse(fs.readFileSync(p, "utf-8")) as Record<string, unknown>;
  } catch {
    st = {};
  }
  st["__polyrepl_learning_min_samples__"] = n;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(st, null, 2), "utf-8");
}

/** Read __polyrepl_learning_min_samples__ with default 20 (T-flag-01). */
export function getMinSamples(): number {
  try {
    const root = process.cwd();
    const p = path.join(root, ".agent", LEARNING_STATE_FILE);
    const st = JSON.parse(fs.readFileSync(p, "utf-8")) as Record<string, unknown>;
    const n = Number(st["__polyrepl_learning_min_samples__"]);
    if (Number.isFinite(n) && n >= 5 && n <= 500) return n;
  } catch {
    // fall through to default
  }
  return 20;
}
