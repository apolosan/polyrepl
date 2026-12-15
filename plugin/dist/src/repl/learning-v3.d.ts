import { type OverallWeights } from "./learning-flag.js";
export declare const SITUATION_REL: string;
/** RNF-2003: the [SITUATION] body mirrors the [CONTEXT] cap. */
export declare const SITUATION_BODY_MAX = 1500;
/** RNF-2003: the [RECOMMENDED_ACTIONS] body is bounded (2x the [CONTEXT] cap). */
export declare const RECOMMENDED_BODY_MAX = 4000;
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
    floor?: {
        current?: number;
        required?: number;
    };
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
/** Labels the envelope renders for the v3 sections (kept as a function so RF-762 wiring stays live). */
export declare function v3SectionLabels(): {
    situation: string;
    recommended: string;
};
export declare function readRecommendations(projectRoot?: string): RecommendationsFile | undefined;
export declare function readSituation(projectRoot?: string): SituationFile | undefined;
/** RF-2003/RNF-2003: the [SITUATION] body, capped; undefined when absent or empty (omit section). */
export declare function buildSituationBody(projectRoot?: string): string | undefined;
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
export declare function computeOverallScore(score: number, throughputBps: number, similarity: number, opts?: OverallScoreOptions): number | undefined;
/** RF-OS-03: B/s with 1024-based units, at most one decimal (`59 KB/s`, `101.3 KB/s`, `90 B/s`). */
export declare function formatThroughput(bps: number): string;
/** RF-OS-04: processed bytes per second; a 0 ms turn counts as 1 ms. Undefined for invalid input. */
export declare function computeThroughputBps(bytes: number, durationMs: number): number | undefined;
/**
 * RF-2008/RF-2009/RNF-2007: the [RECOMMENDED_ACTIONS] body.
 *
 * Omitted (undefined) whenever there is nothing to recommend: no file, inactive payload, empty or
 * below-floor list. Each line carries rank, score (one decimal) and the ACTION narrative; the body
 * closes with the advisory notice and is hard-capped at RECOMMENDED_BODY_MAX.
 */
export declare function buildRecommendedActionsBody(projectRoot?: string): string | undefined;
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
export declare function resolveZlib(): typeof import("node:zlib") | undefined;
/** Step 5: decompress body_zstd_b64 if present; return undefined otherwise. */
export declare function decompressBodyField(line: unknown): string | undefined;
/**
 * RF-2001/RF-2002/RF-2005: the v3 lines appended to the [LEARNING] card — counters, cluster state,
 * the pair floor progress and any degradation. Pure data, ASCII-bounded by the card renderer.
 */
export declare function buildLearningV3Lines(projectRoot?: string): string[];
import { type LearnerTurnChannel } from "./learner-channel.js";
/**
 * RF-2015: directory that holds the `learning` package next to this module (`dist/python`).
 *
 * ROOT CAUSE (fixed 2026-09-27): pi loads the extension as ESM, where `__dirname` does not exist.
 * The previous implementation used it unconditionally, so EVERY learner CLI invocation threw
 * `ReferenceError: __dirname is not defined` and the old swallow-everything catch hid it — the
 * per-turn recommend/record pass never ran and `recommendations.json` was never refreshed.
 * Never throws: a resolution failure degrades to the process cwd instead of breaking the turn.
 */
export declare function pythonRootDir(): string;
/**
 * RF-2015: injected execution seam — the same DI convention as the `spawner` seam in
 * `session-hooks.ts`. Tests supply a fake; production leaves it undefined and uses `execFileSync`.
 */
export type LearnerExecute = (command: string, argv: string[], options: {
    cwd: string;
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
}) => string;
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
export declare const LEARNER_CLI_TIMEOUT_MS = 25000;
/**
 * RF-2015: resolve the interpreter for the per-turn learner CLI.
 *
 * Order: the interpreter the REPL session resolved (source of truth) → `PYREPL_PYTHON` → bare
 * `python3`. An argv prefix is only ever returned together with the interpreter it belongs to, so a
 * uv-style prefix can never be prepended to an unrelated `python3`.
 */
export declare function resolveLearnerCommand(opts?: LearnerCliOptions): {
    command: string;
    argvPrefix: string[];
};
/**
 * RF-2006/RF-2004: ONE process invocation per polyrepl turn.
 *
 * RNF-2006: every failure degrades to `undefined` and never throws. RNF-2011: the reason reaches
 * `opts.onError` so the caller can journal it — the previous silent catch is what hid the fact that
 * the pass never ran in the live host.
 */
export declare function runLearnerCli(args: string[], projectRoot: string, opts?: LearnerCliOptions, mode?: LearnerCliMode): Record<string, unknown> | undefined;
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
export declare function runRecommendCli(projectRoot: string, envText: string | undefined, topK: number | undefined, opts: LearnerCliOptions & {
    execute: LearnerExecute;
}): Record<string, unknown> | undefined;
export declare function runRecommendCli(projectRoot: string, envText: string | undefined, topK: number | undefined, opts: LearnerCliOptions & {
    channel: LearnerTurnChannel;
}): Promise<Record<string, unknown> | undefined>;
export declare function runRecommendCli(projectRoot: string, envText?: string, topK?: number, opts?: LearnerCliOptions): Promise<Record<string, unknown> | undefined>;
/** RF-2001: cap for the script excerpt used when no action narrative exists. */
export declare const ACTION_SCRIPT_CAP = 400;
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
export declare function actionTextForTurn(contextGeneral: string | undefined | null, code: string, 
/** RF-1115: what was executed — a script (default) or a tool call (tool-call payload). */
actionKind?: "script" | "tool"): string;
/**
 * RF-2004: register the turn's `(environment, action, SCORE)` pair. The score comes from the
 * `[reinforcement] [score:±N]` sub-section and is MANDATORY — a missing score is rejected by the
 * Python validator (never coerced).
 */
export declare function runRecordTurnCli(projectRoot: string, envText: string | undefined, actionText: string | undefined, score: number | undefined, turn: string | undefined, opts: LearnerCliOptions & {
    execute: LearnerExecute;
}): Record<string, unknown> | undefined;
export declare function runRecordTurnCli(projectRoot: string, envText: string | undefined, actionText: string | undefined, score: number | undefined, turn: string | undefined, opts: LearnerCliOptions & {
    channel: LearnerTurnChannel;
}): Promise<Record<string, unknown> | undefined>;
export declare function runRecordTurnCli(projectRoot: string, envText: string | undefined, actionText: string | undefined, score: number | undefined, turn?: string, opts?: LearnerCliOptions): Promise<Record<string, unknown> | undefined>;
/** Extract the `[reinforcement] [score:±N]` value from a reflection block (RF-160/RF-174). */
export declare function parseReinforcementScore(reflection: string | undefined): number | undefined;
/**
 * RF-200: preflight check — verify that node:zlib supports zstd on this host.
 * Used at module load time to fail fast with a friendly error on hosts without zstd
 * (Bun >= 1.3 ships native zstd; older hosts may need the `fzstd` polyfill).
 */
export declare function preflightZstdSupport(): boolean;
