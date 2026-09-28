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
import { BODIES_ENABLED_KEY } from "./learning-flag.js";

export const V3_STATUS_REL = path.join(".agent", "learning", "v3_status.json");
export const RECOMMENDATIONS_REL = path.join(".agent", "learning", "recommendations.json");
export const SITUATION_REL = path.join(".agent", "learning", "situation.json");
/** RNF-2003: the [SITUATION] body mirrors the [CONTEXT] cap. */
export const SITUATION_BODY_MAX = 2000;
/** RNF-2003: the [RECOMMENDED_ACTIONS] body is bounded (2x the [CONTEXT] cap). */
export const RECOMMENDED_BODY_MAX = 4000;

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
}

export interface RecommendationLine {
  rank?: number;
  score?: number;
  text?: string;
  freq?: number;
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

export function readV3Status(projectRoot?: string): V3Status | undefined {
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
  // Step 8 wire: gate on __polyrepl_bodies_enabled__ flag (default false = verbatim rendering).
  const framingEnabled = readBodiesEnabledFlag(projectRoot);
  const currentSignal = framingEnabled ? readCurrentSignal(projectRoot) : "this turn";
  const rendered: string[] = [];
  for (const line of lines) {
    const rank = Number.isFinite(line.rank) ? Number(line.rank) : rendered.length + 1;
    const score = Number.isFinite(line.score) ? Number(line.score).toFixed(1) : "0.0";
    const freq = Number.isFinite(line.freq) ? Number(line.freq) : 0;
    // Step 5 wire: prefer decompressed body_zstd_b64 (lossless), fall back to text.
    const bodyText = decompressBodyField(line) ?? String(line.text ?? "").trim().slice(0, 160);
    if (bodyText === "") continue;
    if (framingEnabled) {
      rendered.push(t("learning.recommendation.framed", {
        past_context: bodyText,
        current_signal: currentSignal,
        score, freq: String(freq),
      }));
    } else {
      rendered.push(t("learning.v3.line", { rank: String(rank), score, freq: String(freq), text: bodyText }));
    }
  }
  if (rendered.length === 0) return undefined;
  rendered.push(t("learning.recommendation.notice"));
  return rendered.join("\n").slice(0, RECOMMENDED_BODY_MAX);
}

// ---- T-rec-04 / T-zstd-01: zstd decompression helpers ----------------------------

/** Step 5: decompress body_zstd_b64 if present; return undefined otherwise. */
export function decompressBodyField(line: unknown): string | undefined {
  if (!line || typeof line !== "object") return undefined;
  const b64 = (line as { body_zstd_b64?: unknown }).body_zstd_b64;
  if (typeof b64 !== "string" || b64.length === 0) return undefined;
  try {
    // Bun >= 1.3 ships node:zlib.zstdDecompressSync natively.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const zlib = require("node:zlib") as typeof import("node:zlib");
    const buf = Buffer.from(b64, "base64");
    const decoded = zlib.zstdDecompressSync(buf);
    return decoded.toString("utf-8");
  } catch {
    return undefined;
  }
}

// ---- Step 8 wire: rollback flag + [SITUATION] signal --------------------------------

function readBodiesEnabledFlag(projectRoot?: string): boolean {
  try {
    const root = projectRoot ?? process.cwd();
    const p = path.join(root, ".agent", "polyrepl-state.json");
    const st = JSON.parse(fs.readFileSync(p, "utf-8")) as Record<string, unknown>;
    return st[BODIES_ENABLED_KEY] === true;
  } catch {
    return false;
  }
}

function readCurrentSignal(projectRoot?: string): string {
  try {
    const sit = readSituation(projectRoot);
    const text = typeof sit?.text === "string" ? sit.text.trim() : "";
    if (text === "") return "this turn";
    return text.slice(0, 120);
  } catch {
    return "this turn";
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
  lines.push(t("learning.v3.clusters", { k: String(status.clusters ?? 0), kmax: String(status.k_max ?? 0) }));
  lines.push(t("learning.v3.topK", { k: String(status.top_k ?? 3) }));
  lines.push(t("learning.v3.floor", { current: String(pairs), required: String(status.min_samples ?? 20) }));
  if (status.degraded) lines.push(t("learning.v3.degraded", { reason: String(status.degraded) }));
  return lines;
}


// ============================================================================
// G2/G3 — per-turn CLI bridge to the Python learner
// ============================================================================
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
}

/** Cold-start budget for the learner CLI (it imports the keras-backed modules). */
export const LEARNER_CLI_TIMEOUT_MS = 8000;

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
 * RF-2006/RF-2007: compute the recommendations for the current environment BEFORE the envelope is
 * rendered (the Python side writes `recommendations.json`, which `buildRecommendedActionsBody` reads).
 */
export function runRecommendCli(
  projectRoot: string,
  envText: string | undefined,
  topK?: number,
  opts: LearnerCliOptions = {},
): Record<string, unknown> | undefined {
  const args: string[] = [];
  if (envText) args.push("--env-text", envText);
  if (topK !== undefined) args.push("--top-k", String(topK));
  return runLearnerCli(args, projectRoot, opts, "recommend");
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
  turn?: string,
  opts: LearnerCliOptions = {},
): Record<string, unknown> | undefined {
  if (score === undefined || Number.isNaN(score)) return undefined;
  const args = ["--record-turn", "--score", String(score)];
  if (envText) args.push("--env-text", envText);
  if (actionText) args.push("--action-text", actionText);
  if (turn) args.push("--turn", turn);
  return runLearnerCli(args, projectRoot, opts, "record-turn");
}

/** Extract the `[reinforcement] [score:±N]` value from a reflection block (RF-160/RF-174). */
export function parseReinforcementScore(reflection: string | undefined): number | undefined {
  if (!reflection) return undefined;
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
    // dynamic import avoids a hard dep on zstd at parse time
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const zlib = require("node:zlib") as typeof import("node:zlib");
    // Try a tiny roundtrip; both encode and decode must succeed.
    const sample = zlib.zstdCompressSync(Buffer.from("polyrepl-preflight"));
    const back = zlib.zstdDecompressSync(sample);
    return back.toString("utf-8") === "polyrepl-preflight";
  } catch {
    return false;
  }
}
