/**
 * RF-2001..RF-2012 (v3): envelope surfaces of the ACTION_UNIVERSE x ENVIRONMENT_UNIVERSE learner.
 *
 * Two NEW sections, both additive (absent when the learner is off, below the pair floor, or when the
 * source file is missing — RNF-2007):
 *
 *   [SITUATION]            = the RLM/sub-LLM interpretation of the EXECUTION ENVIRONMENT, natural
 *                            language, <= 2000 chars (the [ENV]/[AMBIENTE] runtime section is a
 *                            DIFFERENT, pre-existing section and is never touched).
 *   [RECOMMENDED_ACTIONS]  = the top-K (env, action, score) pairs of the current situation, ranked by
 *                            (score, frequency), each rendered as its stored ACTION narrative, closed
 *                            by the advisory notice (recommendations are NOT obligations).
 *
 * This module is pure file I/O + rendering: the Python side owns embedding, pairing, the 20-sample
 * floor and the Keras X-Means pass, and publishes `v3_status.json` / `recommendations.json`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { t } from "../i18n/index.js";
import { redact } from "../rlm/redact.js";
import { effectiveStrictFollow } from "./strict-follow-flag.js";
import { SYNTHESIZED_REINFORCEMENT_MARKER } from "./normalize-reflection.js";
import { OS_WEIGHTS_DEFAULT, normalizeWeights, recallLearningWeights, type OverallWeights } from "./learning-flag.js";

const V3_STATUS_REL = path.join(".agent", "learning", "v3_status.json");
const RECOMMENDATIONS_REL = path.join(".agent", "learning", "recommendations.json");
export const SITUATION_REL = path.join(".agent", "learning", "situation.json");
/** RNF-2003: the [SITUATION] body mirrors the [CONTEXT] cap. */
export const SITUATION_BODY_MAX = 1500;
/** RNF-2003: the [RECOMMENDED_ACTIONS] body is bounded (2x the [CONTEXT] cap). */
export const RECOMMENDED_BODY_MAX = 4000;

/** RNF-2016: per-item narrative floor kept when the body budget has to be shared by k items. */
const RECOMMENDED_ITEM_MIN = 160;

export interface V3Status {
  action_universe_size?: number;
  env_universe_size?: number;
  pair_count?: number;
  clusters?: number;
  k_max?: number;
  top_k?: number;
  min_samples?: number;
  recommendations_count?: number;
  active?: boolean;
  reason?: string;
  degraded?: string | null;
  /** RF-2016: wall-clock of the last recommend pass (ms) — rendered next to the cluster count. */
  runtime_ms?: number;
  /** RF-2026: the ranker mode the pass that wrote this status ran (`knn` | `xmeans`). */
  mode?: string;
}

/** RF-2026: true when the status was written by a k-NN pass (no X-Means pass ran). */
function statusRanKnn(status: V3Status): boolean {
  const norm = typeof status.mode === "string" ? status.mode.trim().toLowerCase().replace(/-/g, "") : "";
  return norm === "knn";
}

export interface RecommendationLine {
  rank?: number;
  score?: number;
  text?: string;
  freq?: number;
  /** RF-2021/RF-2023: k-NN cosine between the current environment and the matched env row. */
  similarity?: number;
  /** RF-OS-12: processed bytes per second of the turn that produced this strategy (B/s). */
  throughput?: number;
}

export interface RecommendationsFile {
  ts?: number;
  active?: boolean;
  reason?: string;
  floor?: { current?: number; required?: number };
  clusters?: number;
  top_k?: number;
  degraded?: string | null;
  lines?: RecommendationLine[];
  /** RF-OS-27: memory-wide maximum throughput (B/s), the global Min-Max bound of the Overall Score. */
  throughput_max?: number;
}

export interface SituationFile {
  text?: string;
  ts?: number;
  section?: string;
  degraded?: string | null;
}

function readJson<T>(rel: string, projectRoot?: string): T | undefined {
  try {
    const p = path.join(projectRoot ?? process.cwd(), rel);
    if (!fs.existsSync(p)) return undefined;
    const data = JSON.parse(fs.readFileSync(p, "utf8")) as unknown;
    return typeof data === "object" && data !== null ? (data as T) : undefined;
  } catch {
    return undefined;                      // RNF-2006: a corrupt file degrades, never throws
  }
}

/** Labels the envelope renders for the v3 sections (kept as a function so RF-762 wiring stays live). */
export function v3SectionLabels(): { situation: string; recommended: string } {
  return { situation: t("env.section.SITUATION"), recommended: t("env.section.RECOMMENDED_ACTIONS") };
}

function readV3Status(projectRoot?: string): V3Status | undefined {
  return readJson<V3Status>(V3_STATUS_REL, projectRoot);
}

export function readRecommendations(projectRoot?: string): RecommendationsFile | undefined {
  return readJson<RecommendationsFile>(RECOMMENDATIONS_REL, projectRoot);
}

export function readSituation(projectRoot?: string): SituationFile | undefined {
  return readJson<SituationFile>(SITUATION_REL, projectRoot);
}

/** RF-2003/RNF-2003: the [SITUATION] body, capped; undefined when absent or empty (omit section). */
export function buildSituationBody(projectRoot?: string): string | undefined {
  const rec = readSituation(projectRoot);
  const text = typeof rec?.text === "string" ? rec.text.trim() : "";
  if (text === "") return undefined;
  return text.slice(0, SITUATION_BODY_MAX);
}

export interface OverallScoreOptions {
  /** Memory-wide maximum throughput (B/s); without a positive finite value the throughput term is dropped. */
  throughputMax?: number;
  /** Relative weights; invalid weights fall back to the equal defaults. */
  weights?: OverallWeights;
}

/**
 * RF-OS-01 (amended 2026-12-08) / RF-OS-20..24: Overall Score = weighted mean of three Min-Max-normalized
 * terms, so OS is always in [0, 1] and never decreases when any input improves:
 *   S^ = (clamp(S, -10, 10) + 10) / 20,  T^ = min(1, ln(1 + T) / ln(1 + Tmax)),  Si in [0, 1].
 * The bounds are global (fixed scales + memory-wide Tmax), never the displayed list, so an item's OS does
 * not depend on its neighbours (no rank reversal). Undefined for non-finite or negative T, or a similarity
 * outside [0, 1], so nothing downstream ever renders NaN.
 */
export function computeOverallScore(score: number, throughputBps: number, similarity: number,
  opts: OverallScoreOptions = {}): number | undefined {
  if (![score, throughputBps, similarity].every(Number.isFinite)) return undefined;
  if (throughputBps < 0 || similarity < 0 || similarity > 1) return undefined;
  const w = normalizeWeights(opts.weights) ?? OS_WEIGHTS_DEFAULT;
  const sHat = (Math.max(-10, Math.min(10, score)) + 10) / 20;
  const tMax = opts.throughputMax;
  const hasT = typeof tMax === "number" && Number.isFinite(tMax) && tMax > 0;
  const tHat = hasT ? Math.min(1, Math.log1p(throughputBps) / Math.log1p(tMax)) : 0;
  const wT = hasT ? w.throughput : 0;
  const total = w.score + wT + w.similarity;
  // RF-OS-23: only throughput was weighted and no Tmax exists -> fall back to equal score/similarity weights.
  if (total <= 0) return (sHat + similarity) / 2;
  return (w.score * sHat + wT * tHat + w.similarity * similarity) / total;
}

/** RF-OS-03: B/s with 1024-based units, at most one decimal (`59 KB/s`, `101.3 KB/s`, `90 B/s`). */
export function formatThroughput(bps: number): string {
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = bps;
  let u = 0;
  while (value >= 1024 && u < units.length - 1) { value /= 1024; u++; }
  return `${u === 0 ? Math.floor(value) : Number(value.toFixed(1))} ${units[u]}`;
}

/** RF-OS-04: processed bytes per second; a 0 ms turn counts as 1 ms. Undefined for invalid input. */
export function computeThroughputBps(bytes: number, durationMs: number): number | undefined {
  if (!Number.isFinite(bytes) || !Number.isFinite(durationMs) || bytes < 0 || durationMs < 0) return undefined;
  return bytes / (Math.max(durationMs, 1) / 1000);
}

/**
 * RF-2008/RF-2009/RNF-2007: the [RECOMMENDED_ACTIONS] body.
 *
 * Omitted (undefined) whenever there is nothing to recommend: no file, inactive payload, empty or
 * below-floor list. Each line carries rank, score (one decimal) and the ACTION narrative; the body
 * closes with the advisory notice and is hard-capped at RECOMMENDED_BODY_MAX.
 */
export function buildRecommendedActionsBody(projectRoot?: string): string | undefined {
  const rec = readRecommendations(projectRoot);
  const lines = rec?.lines ?? [];
  if (!rec || rec.active !== true || lines.length === 0) return undefined;
  // RF-SF-05: the strict-follow switch replaces the advisory notice with the
  // mandatory one (the default stays advisory).
  const notice = effectiveStrictFollow(projectRoot).recommended_actions
    ? t("strict_follow.recommended_actions.notice")
    : t("learning.recommendation.notice");
  const fallbackNarrative = t("learning.v3.lineNoNarrative");
  const weights = recallLearningWeights(projectRoot);           // RF-OS-25/27
  // RF-2024/RF-2025: ONE item per payload line, in payload order. The letter follows the RENDERED
  // position, never the payload `rank`: deriving it from `rank` produced gaps ("b)", "c)") as soon
  // as one line was skipped. A line without a narrative renders the catalog fallback instead of
  // being dropped, so [RECOMMENDED_ACTIONS] always shows as many items as the payload carries.
  const framed = lines.map((line, index) => {
    const score = Number.isFinite(line.score) ? Number(line.score).toFixed(1) : "0.0";
    // RF-2021: the item closes with the similarity factor of the matched neighbour (k-NN cosine /
    // X-Means pass). RNF-2015: a legacy or degraded value is omitted, never rendered as NaN.
    const sim = line.similarity;
    const simText = typeof sim === "number" && Number.isFinite(sim) && sim >= 0 && sim <= 1
      ? sim.toFixed(4)
      : undefined;
    // RF-OS-05: Throughput and Overall Score ride along only when their inputs are valid.
    const tp = line.throughput;
    // RF-OS-13: legacy/invalid throughput counts as T = 0 (always shown, never omitted).
    const tpBps = typeof tp === "number" && Number.isFinite(tp) && tp > 0 ? tp : 0;
    const overall = simText === undefined ? undefined
      : computeOverallScore(Number.isFinite(line.score) ? Number(line.score) : 0, tpBps, Number(sim),
        { throughputMax: rec.throughput_max, weights });
    const fields = t("learning.v3.lineThroughput", { throughput: formatThroughput(tpBps) })
      + (simText === undefined ? "" : t("learning.v3.lineSimilarity", { similarity: simText }))
      + (overall === undefined ? "" : t("learning.v3.lineOverall", { overall: overall.toFixed(4) }));
    // Step 5 wire: prefer decompressed body_zstd_b64 (lossless), fall back to text.
    const narrative = decompressBodyField(line) ?? String(line.text ?? "").trim();
    return {
      letter: String.fromCharCode(0x61 + index),  // 'a','b','c',... by rendered position
      score,
      narrative: narrative === "" ? fallbackNarrative : narrative,
      fields,
    };
  });
  const renderItems = (cap?: number): string[] => {
    const out: string[] = [];
    for (const item of framed) {
      const text = cap === undefined ? item.narrative : clampNarrative(item.narrative, cap);
      out.push(t("learning.v3.line", { letter: item.letter, score: item.score, text, fields: item.fields }));
      out.push("");  // blank line between items for visual breathing room
    }
    return out;
  };
  // RNF-2016: every payload line survives the body cap. Whole narratives are kept whenever the
  // section already fits (no regression for small k); otherwise each narrative gets the same
  // per-item budget so the LAST item is never the one the cap cuts away.
  const whole = renderItems();
  whole.push(notice);
  const wholeBody = whole.join("\n");
  if (wholeBody.length <= RECOMMENDED_BODY_MAX) return wholeBody;
  const overhead = framed.reduce(
    (sum, item) => sum + t("learning.v3.line", { letter: item.letter, score: item.score, text: "", fields: item.fields }).length + 2, 0);
  const perItem = Math.max(RECOMMENDED_ITEM_MIN,
    Math.floor((RECOMMENDED_BODY_MAX - notice.length - overhead - 1) / framed.length));
  const fitted = renderItems(perItem);
  fitted.push(notice);
  return fitted.join("\n").slice(0, RECOMMENDED_BODY_MAX);
}

/**
 * RNF-2016: hard clamp for a single narrative inside the [RECOMMENDED_ACTIONS] body budget.
 * Truncation is marked with an ellipsis so the agent can tell a clamped narrative from a short one.
 */
function clampNarrative(text: string, cap: number): string {
  if (cap <= 0) return "";
  if (text.length <= cap) return text;
  return text.slice(0, Math.max(1, cap - 1)) + "\u2026";
}

// ---- T-rec-04 / T-zstd-01: zstd decompression helpers ----------------------------

/**
 * Reach `node:zlib` without CommonJS `require`.
 *
 * RF-2008: pi loads this extension as ESM, where `require` is not defined. The bare
 * `require("node:zlib")` threw, the catch swallowed it, `decompressBodyField` returned
 * undefined and every rendered recommendation silently fell back to the 400-char `text`
 * preview - which is why the actions ended mid-sentence.
 *
 * Node >= 22.3 and Bun expose builtins to ESM through `process.getBuiltinModule`; CommonJS
 * hosts keep the `require` path. Never throws: an unusable runtime just reports undefined.
 */
export function resolveZlib(): typeof import("node:zlib") | undefined {
  const g = globalThis as {
    require?: (id: string) => unknown;
    process?: { getBuiltinModule?: (id: string) => unknown };
  };
  try {
    const z = g.process?.getBuiltinModule?.("node:zlib");
    if (z) return z as typeof import("node:zlib");
  } catch {
    /* runtime without getBuiltinModule */
  }
  try {
    if (typeof g.require === "function") {
      return g.require("node:zlib") as typeof import("node:zlib");
    }
  } catch {
    /* no CommonJS require (ESM) */
  }
  return undefined;
}

/** Step 5: decompress body_zstd_b64 if present; return undefined otherwise. */
export function decompressBodyField(line: unknown): string | undefined {
  if (!line || typeof line !== "object") return undefined;
  const b64 = (line as { body_zstd_b64?: unknown }).body_zstd_b64;
  if (typeof b64 !== "string" || b64.length === 0) return undefined;
  try {
    const zlib = resolveZlib();
    if (!zlib?.zstdDecompressSync) return undefined;
    const buf = Buffer.from(b64, "base64");
    const decoded = zlib.zstdDecompressSync(buf);
    return decoded.toString("utf-8");
  } catch {
    return undefined;
  }
}

/**
 * RF-2001/RF-2002/RF-2005: the v3 lines appended to the [LEARNING] card — counters, cluster state,
 * the pair floor progress and any degradation. Pure data, ASCII-bounded by the card renderer.
 */
export function buildLearningV3Lines(projectRoot?: string): string[] {
  const status = readV3Status(projectRoot);
  if (!status) return [];
  const lines: string[] = [];
  const actions = status.action_universe_size ?? 0;
  const envs = status.env_universe_size ?? 0;
  const pairs = status.pair_count ?? 0;
  lines.push(t("learning.v3.counters", { actions: String(actions), environments: String(envs), pairs: String(pairs) }));
  // RF-2026/RF-2027: the clusters line reports the X-Means pass — its REAL count,
  // k_max and runtime (RF-2016). A k-NN pass runs no clustering, so the line
  // would report a non-event and is omitted. The mode is the one the pass that
  // WROTE these numbers ran; a status without the field keeps the line.
  if (!statusRanKnn(status)) {
    const ms = Number(status.runtime_ms);
    lines.push(t("learning.v3.clusters", {
      k: String(status.clusters ?? 0),
      kmax: String(status.k_max ?? 0),
      ms: Number.isFinite(ms) && ms > 0 ? `, ${Math.round(ms)}ms` : "",
    }));
  }
  lines.push(t("learning.v3.topK", { k: String(status.top_k ?? 3) }));
  lines.push(t("learning.v3.floor", { current: String(pairs), required: String(status.min_samples ?? 20) }));
  if (status.degraded) lines.push(t("learning.v3.degraded", { reason: String(status.degraded) }));
  return lines;
}


// ============================================================================
// G2/G3 — per-turn bridge to the Python learner
// ============================================================================
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  installLearnerChannelExitHook,
  learnerChannelFor,
  type LearnerRequest,
  type LearnerTurnChannel,
} from "./learner-channel.js";

/**
 * RF-2015: directory that holds the `learning` package next to this module (`dist/python`).
 *
 * ROOT CAUSE (fixed 2026-09-27): pi loads the extension as ESM, where `__dirname` does not exist.
 * The previous implementation used it unconditionally, so EVERY learner CLI invocation threw
 * `ReferenceError: __dirname is not defined` and the old swallow-everything catch hid it — the
 * per-turn recommend/record pass never ran and `recommendations.json` was never refreshed.
 * Never throws: a resolution failure degrades to the process cwd instead of breaking the turn.
 */
export function pythonRootDir(): string {
  let dir = "";
  try {
    dir = path.dirname(fileURLToPath(import.meta.url));
  } catch {
    if (typeof __dirname === "string") dir = __dirname;   // CJS build (defensive)
  }
  return path.join(dir || process.cwd(), "..", "python");
}

/**
 * RF-2015: injected execution seam — the same DI convention as the `spawner` seam in
 * `session-hooks.ts`. Tests supply a fake; production leaves it undefined and uses `execFileSync`.
 */
export type LearnerExecute = (
  command: string,
  argv: string[],
  options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
) => string;

export type LearnerCliMode = "recommend" | "record-turn";

/** RNF-2011: failure detail handed to the caller's error sink (the tool wiring journals it). */
export interface LearnerCliFailure {
  mode: LearnerCliMode;
  command: string;
  reason: string;
}

export interface LearnerCliOptions {
  /** Interpreter resolved by the REPL session (RF-2015) — the one that carries the learning deps. */
  pythonBin?: string;
  /** argv the resolved interpreter needs (e.g. `uv run --no-project … python`). */
  argvPrefix?: string[];
  env?: NodeJS.ProcessEnv;
  execute?: LearnerExecute;
  onError?: (info: LearnerCliFailure) => void;
  timeoutMs?: number;
  /** RF-OS-04: processed bytes per second of the recorded turn (B/s), stored with the pair. */
  throughput?: number;
  /** RF-LEARN-WARM-02: cooperative cancellation for the warm-channel request. */
  signal?: AbortSignal;
  /**
   * RF-LEARN-WARM-02: warm-channel seam. Production leaves it undefined (the module resolves one
   * channel per interpreter); tests inject a fake or force the async path.
   */
  channel?: LearnerTurnChannel;
}

/**
 * Cold-start budget for the learner CLI (it imports the keras-backed modules).
 *
 * RF-2006/RNF-2011: 8000ms was BELOW the measured 14.1s cold start on this host, so
 * execFileSync aborted every pass, `runLearnerCli` reported the error and
 * `v3_status.json` froze (observed: 87 minutes stale). The budget must clear the
 * observed latency with margin; raise it further if the boot is optimised instead.
 */
export const LEARNER_CLI_TIMEOUT_MS = 25000;

/**
 * RF-2015: resolve the interpreter for the per-turn learner CLI.
 *
 * Order: the interpreter the REPL session resolved (source of truth) → `PYREPL_PYTHON` → bare
 * `python3`. An argv prefix is only ever returned together with the interpreter it belongs to, so a
 * uv-style prefix can never be prepended to an unrelated `python3`.
 */
export function resolveLearnerCommand(opts: LearnerCliOptions = {}): { command: string; argvPrefix: string[] } {
  const env = opts.env ?? process.env;
  if (opts.pythonBin && opts.pythonBin.length > 0) {
    return { command: opts.pythonBin, argvPrefix: opts.argvPrefix ?? [] };
  }
  if (env.PYREPL_PYTHON && env.PYREPL_PYTHON.length > 0) {
    return { command: env.PYREPL_PYTHON, argvPrefix: [] };
  }
  return { command: "python3", argvPrefix: [] };
}

/** RNF-2006: even a path-resolution failure must never escape and break the tool call. */
function safePythonRootDir(): string {
  try {
    return pythonRootDir();
  } catch {
    return "";
  }
}

function defaultExecute(
  command: string,
  argv: string[],
  options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
): string {
  return execFileSync(command, argv, {
    cwd: options.cwd,
    timeout: options.timeoutMs,
    encoding: "utf8",
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * RF-2006/RF-2004: ONE process invocation per polyrepl turn.
 *
 * RNF-2006: every failure degrades to `undefined` and never throws. RNF-2011: the reason reaches
 * `opts.onError` so the caller can journal it — the previous silent catch is what hid the fact that
 * the pass never ran in the live host.
 */
export function runLearnerCli(
  args: string[],
  projectRoot: string,
  opts: LearnerCliOptions = {},
  mode: LearnerCliMode = "recommend",
): Record<string, unknown> | undefined {
  const { command, argvPrefix } = resolveLearnerCommand(opts);
  const baseEnv = opts.env ?? process.env;
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    PYTHONPATH: safePythonRootDir(),
    KERAS_BACKEND: baseEnv.KERAS_BACKEND ?? "torch",
  };
  const argv = [...argvPrefix, "-m", "learning.recommend", "--project-root", projectRoot, ...args];
  const report = (reason: string): undefined => {
    opts.onError?.({ mode, command, reason });
    return undefined;
  };
  let stdout: string;
  try {
    stdout = (opts.execute ?? defaultExecute)(command, argv, {
      cwd: projectRoot,
      timeoutMs: opts.timeoutMs ?? LEARNER_CLI_TIMEOUT_MS,
      env,
    });
  } catch (err) {
    return report(err instanceof Error ? err.message : String(err));
  }
  const line = String(stdout).trim().split("\n").filter(Boolean).pop() ?? "";
  if (line === "") return report("empty stdout");
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return report(`unparseable json: ${line.slice(0, 120)}`);
  }
}

/**
 * RF-2006/RF-2007 + RF-LEARN-WARM-02: compute the recommendations for the current environment
 * BEFORE the envelope is rendered (the Python side writes `recommendations.json`, which
 * `buildRecommendedActionsBody` reads).
 *
 * Return shape is deliberately hybrid, and that is a compatibility contract locked by
 * `tests/unit/learner-turn-channel-wiring.test.ts` (Restriction 15):
 *   - `opts.channel` or the production path -> a Promise (the tool awaits it; the event loop is
 *     never blocked while the learner works);
 *   - `opts.execute` (the documented DI seam) -> the plain object, synchronously, exactly as before,
 *     so the legacy invoker battery keeps asserting the same values.
 * Every channel failure degrades to the sync CLI and reports through `onError`.
 */
export function runRecommendCli(
  projectRoot: string,
  envText: string | undefined,
  topK: number | undefined,
  opts: LearnerCliOptions & { execute: LearnerExecute },
): Record<string, unknown> | undefined;
export function runRecommendCli(
  projectRoot: string,
  envText: string | undefined,
  topK: number | undefined,
  opts: LearnerCliOptions & { channel: LearnerTurnChannel },
): Promise<Record<string, unknown> | undefined>;
export function runRecommendCli(
  projectRoot: string,
  envText?: string,
  topK?: number,
  opts?: LearnerCliOptions,
): Promise<Record<string, unknown> | undefined>;
export function runRecommendCli(
  projectRoot: string,
  envText: string | undefined,
  topK?: number,
  opts: LearnerCliOptions = {},
): Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined> {
  // RF-3106: the query is redacted like the stored narratives it is matched against.
  if (envText !== undefined) envText = redact(envText);
  const args: string[] = [];
  if (envText) args.push("--env-text", envText);
  if (topK !== undefined) args.push("--top-k", String(topK));
  const request: LearnerRequest = { op: "recommend", projectRoot };
  if (envText !== undefined) request.envText = envText;
  if (topK !== undefined) request.topK = topK;
  return dispatchLearnerTurn(args, projectRoot, request, opts, "recommend");
}

/** RF-2001: cap for the script excerpt used when no action narrative exists. */
export const ACTION_SCRIPT_CAP = 400;

/**
 * RF-2001/RF-2004/RF-2020: the ACTION narrative recorded for a turn.
 *
 * `universes.write` is content-addressed (blake2b(kind + NUL + text)) and uses
 * INSERT OR REPLACE, so an EMPTY or constant action text collapses every such turn into
 * ONE action row — the reported "1319 actions vs 1418 environments" divergence, where 96
 * turns shared the empty text and one action_id concentrated 95 pairs.
 *
 * A degradation notice is not an action narrative either, so it is treated as missing and a
 * bounded, whitespace-normalised excerpt of the executed script is recorded instead: distinct
 * turns stay distinct, while an identical script keeps the same id (content-addressed
 * idempotency). An empty script yields "" and the writer rejects the turn, never coercing it.
 */
export function actionTextForTurn(
  contextGeneral: string | undefined | null,
  code: string,
  /** RF-1115: what was executed — a script (default) or a tool call (tool-call payload). */
  actionKind: "script" | "tool" = "script",
): string {
  const general = (contextGeneral ?? "").trim();
  if (general !== "" && !general.startsWith("(context ")) return general;
  const flat = String(code ?? "").replace(/\s+/g, " ").trim();
  if (flat === "") return "";
  // The excerpt stays content-addressed: two distinct tool calls remain two distinct
  // actions; only the label changes.
  const prefix = actionKind === "tool" ? "tool call" : "executed script";
  return `${prefix}: ${flat.slice(0, ACTION_SCRIPT_CAP)}`;
}

/**
 * RF-2004: register the turn's `(environment, action, SCORE)` pair. The score comes from the
 * `[reinforcement] [score:±N]` sub-section and is MANDATORY — a missing score is rejected by the
 * Python validator (never coerced).
 */
export function runRecordTurnCli(
  projectRoot: string,
  envText: string | undefined,
  actionText: string | undefined,
  score: number | undefined,
  turn: string | undefined,
  opts: LearnerCliOptions & { execute: LearnerExecute },
): Record<string, unknown> | undefined;
export function runRecordTurnCli(
  projectRoot: string,
  envText: string | undefined,
  actionText: string | undefined,
  score: number | undefined,
  turn: string | undefined,
  opts: LearnerCliOptions & { channel: LearnerTurnChannel },
): Promise<Record<string, unknown> | undefined>;
export function runRecordTurnCli(
  projectRoot: string,
  envText: string | undefined,
  actionText: string | undefined,
  score: number | undefined,
  turn?: string,
  opts?: LearnerCliOptions,
): Promise<Record<string, unknown> | undefined>;
export function runRecordTurnCli(
  projectRoot: string,
  envText: string | undefined,
  actionText: string | undefined,
  score: number | undefined,
  turn?: string,
  opts: LearnerCliOptions = {},
): Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined> {
  if (score === undefined || Number.isNaN(score)) return undefined;
  // RF-3106 / RNF-12: narratives are persisted and echoed in [RECOMMENDED_ACTIONS]; the raw-script
  // fallback can carry credentials, so nothing leaves the host (argv or channel) unredacted.
  if (envText !== undefined) envText = redact(envText);
  if (actionText !== undefined) actionText = redact(actionText);
  const args = ["--record-turn", "--score", String(score)];
  if (envText) args.push("--env-text", envText);
  if (actionText) args.push("--action-text", actionText);
  if (turn) args.push("--turn", turn);
  const throughput = opts.throughput !== undefined && Number.isFinite(opts.throughput) ? opts.throughput : undefined;
  if (throughput !== undefined) args.push("--throughput", String(throughput));
  const request: LearnerRequest = { op: "record-turn", projectRoot, score };
  if (throughput !== undefined) request.throughput = throughput;
  if (envText !== undefined) request.envText = envText;
  if (actionText !== undefined) request.actionText = actionText;
  if (turn !== undefined) request.turn = turn;
  return dispatchLearnerTurn(args, projectRoot, request, opts, "record-turn");
}

/**
 * RF-LEARN-WARM-02: route one learner turn to the warm channel, or to the legacy sync CLI when the
 * caller injected an executor or the channel failed. Never throws (RNF-2011 / RNF-2006).
 */
function dispatchLearnerTurn(
  args: string[],
  projectRoot: string,
  request: LearnerRequest,
  opts: LearnerCliOptions,
  mode: LearnerCliMode,
): Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined> {
  // Legacy DI path wins: an injected executor means "run this synchronously", the contract the
  // existing invoker battery asserts (`not.toBeInstanceOf(Promise)`).
  if (!opts.channel && opts.execute) return runLearnerCli(args, projectRoot, opts, mode);
  const channel = opts.channel ?? productionChannel(projectRoot, opts);
  if (!channel) return runLearnerCli(args, projectRoot, opts, mode);
  return (async () => {
    try {
      const response = await channel.request(request, {
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
        ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
      });
      if (response.ok) return response.result;
      opts.onError?.({ mode, command: "learner-channel", reason: response.reason });
    } catch (err) {
      opts.onError?.({ mode, command: "learner-channel", reason: err instanceof Error ? err.message : String(err) });
    }
    // Documented degradation: the cold CLI is still the fallback of record.
    return runLearnerCli(args, projectRoot, opts, mode);
  })();
}

/**
 * RF-LEARN-WARM-01: the session-wide channel for this interpreter. Resolved once and reused, so the
 * cold start (uv resolution + module graph) is paid at most once per session instead of twice per
 * turn. `pythonRootDir()` carries the learning package (dev: src/python, prod: dist/python).
 */
function productionChannel(projectRoot: string, opts: LearnerCliOptions): LearnerTurnChannel | null {
  const runtimeDir = safePythonRootDir();
  if (runtimeDir === "") return null;
  try {
    const { command, argvPrefix } = resolveLearnerCommand(opts);
    installLearnerChannelExitHook();
    return learnerChannelFor({
      command,
      argvPrefix,
      runtimeDir,
      cwd: projectRoot,
      ...(opts.env !== undefined ? { env: opts.env } : {}),
    });
  } catch {
    return null; // RNF-2006: resolution failure degrades to the sync path, never breaks a turn
  }
}

/** Extract the `[reinforcement] [score:±N]` value from a reflection block (RF-160/RF-174). */
export function parseReinforcementScore(reflection: string | undefined): number | undefined {
  if (!reflection) return undefined;
  // RF-NARR-SCORE-01: a harness-synthesized score is NOT the model's. It must
  // never become a learning signal — the turn records no pair instead of a
  // fabricated zero.
  if (reflection.includes(SYNTHESIZED_REINFORCEMENT_MARKER)) return undefined;
  const m = /\[score:\s*([+-]?\d+)\s*\]/i.exec(reflection);
  if (!m || m[1] === undefined) return undefined;
  const value = Number.parseInt(m[1], 10);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * RF-200: preflight check — verify that node:zlib supports zstd on this host.
 * Used at module load time to fail fast with a friendly error on hosts without zstd
 * (Bun >= 1.3 ships native zstd; older hosts may need the `fzstd` polyfill).
 */
export function preflightZstdSupport(): boolean {
  try {
    const zlib = resolveZlib();
    if (!zlib?.zstdCompressSync || !zlib?.zstdDecompressSync) return false;
    // Try a tiny roundtrip; both encode and decode must succeed.
    const sample = zlib.zstdCompressSync(Buffer.from("polyrepl-preflight"));
    const back = zlib.zstdDecompressSync(sample);
    return back.toString("utf-8") === "polyrepl-preflight";
  } catch {
    return false;
  }
}
