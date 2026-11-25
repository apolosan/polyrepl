// src/repl/learner-channel.ts — RF-LEARN-WARM-01: the warm learner channel.
//
// Why this module exists: `learning-v3.ts` drove the per-turn learner through
// `execFileSync` — TWO cold subprocesses per polyrepl turn (`recommend` before the envelope,
// `record-turn` after it). On the reference host each cold start was 14.1 s (uv resolution +
// the `learning/__init__` graph) behind a 25 s budget, and `execFileSync` BLOCKS the event loop:
// a stuck `uv` froze the whole turn (191 journaled `spawnSync uv ETIMEDOUT`) and held the
// `serializeSession` queue. This module keeps ONE Python child per session and speaks JSON
// lines to it, so a turn pays the cold start at most once
// per session and never blocks the event loop.
//
// Layering (design patterns: Gateway + Singleton + Serialized Chain):
//   * this module OWNS the policy — lazy spawn, one request in flight, timeout, abort, poisoning;
//   * a `LearnerWorkerHandle` owns the anonymous pipe only (write/line/exit/dispose), which makes
//     the policy unit-testable without spawning an interpreter.
//
// Failure policy (RNF-2006): every transport failure becomes `{ok:false, reason}`; the caller
// (`learning-v3.ts`) degrades to the documented sync CLI. Nothing here ever throws.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

/** One request to `learning/worker.py`. Only defined fields travel on the wire. */
export interface LearnerRequest {
  op: "recommend" | "record-turn";
  projectRoot: string;
  envText?: string;
  actionText?: string;
  score?: number;
  topK?: number;
  turn?: string;
  /** RF-OS-04: B/s of the recorded turn. */
  throughput?: number;
}

export type LearnerChannelResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; reason: string };

/** Interpreter + environment for the worker process (resolved by the caller). */
export interface LearnerWorkerOptions {
  command: string;
  argvPrefix?: string[];
  runtimeDir: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /**
   * Lane tag: workers are partitioned by lane so the background recommend
   * lane can never block (or be blocked by) the record-turn lane. Requests
   * without a lane share the default lane (the record-turn path).
   */
  lane?: string;
}

/** The pipe to the child. Policy-free on purpose. */
export interface LearnerWorkerHandle {
  write(line: string): void;
  onLine(cb: (line: string) => void): void;
  onExit(cb: (reason: string) => void): void;
  dispose(): void;
  readonly dead: boolean;
}

export type LearnerWorkerSpawn = (options: LearnerWorkerOptions) => LearnerWorkerHandle;

export interface LearnerChannelOptions extends Partial<LearnerWorkerOptions> {
  /** DI seam (tests). Defaults to `spawnLearnerWorker`. */
  spawnWorker?: LearnerWorkerSpawn;
  defaultTimeoutMs?: number;
}

/** Same ceiling the sync invoker used (`LEARNER_CLI_TIMEOUT_MS`). */
const DEFAULT_LEARNER_CHANNEL_TIMEOUT_MS = 25_000;

/** Protocol line separator, built without a source escape. */
const LF = String.fromCharCode(10);

export interface LearnerTurnChannel {
  request(
    request: LearnerRequest,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<LearnerChannelResult>;
  /** Lifecycle nicety for the module-level registry; injected channels may omit it. */
  dispose?: () => void;
}

interface ResolvedChannelOptions extends LearnerWorkerOptions {
  spawnWorker: LearnerWorkerSpawn;
  defaultTimeoutMs: number;
}

function resolveOptions(opts: LearnerChannelOptions): ResolvedChannelOptions {
  return {
    command: opts.command ?? "python3",
    argvPrefix: opts.argvPrefix ?? [],
    runtimeDir: opts.runtimeDir ?? "",
    cwd: opts.cwd ?? process.cwd(),
    env: opts.env ?? process.env,
    spawnWorker: opts.spawnWorker ?? spawnLearnerWorker,
    defaultTimeoutMs: opts.defaultTimeoutMs ?? DEFAULT_LEARNER_CHANNEL_TIMEOUT_MS,
  };
}

/** Serialize only the fields the worker knows; `undefined` stays off the wire. */
function encodeLearnerRequest(request: LearnerRequest): string {
  const payload: Record<string, unknown> = { op: request.op, projectRoot: request.projectRoot };
  if (request.envText !== undefined) payload.envText = request.envText;
  if (request.actionText !== undefined) payload.actionText = request.actionText;
  if (request.score !== undefined) payload.score = request.score;
  if (request.topK !== undefined) payload.topK = request.topK;
  if (request.turn !== undefined) payload.turn = request.turn;
  if (request.throughput !== undefined) payload.throughput = request.throughput;
  return JSON.stringify(payload);
}

/** Translate one protocol line; never throws. */
function decodeLearnerResponse(line: string): LearnerChannelResult {
  let payload: unknown;
  try {
    payload = JSON.parse(line);
  } catch {
    return { ok: false, reason: "malformed worker response" };
  }
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (record.ok === true) {
      const result = record.result;
      return { ok: true, result: result && typeof result === "object" ? (result as Record<string, unknown>) : {} };
    }
    if (typeof record.error === "string" && record.error !== "") return { ok: false, reason: record.error };
  }
  return { ok: false, reason: "malformed worker response" };
}

function pythonPathFor(runtimeDir: string, env: NodeJS.ProcessEnv): string {
  const existing = typeof env.PYTHONPATH === "string" ? env.PYTHONPATH : "";
  if (runtimeDir === "") return existing;
  return existing === "" ? runtimeDir : runtimeDir + ":" + existing;
}

/** Real worker: `python -u -m learning.worker` with the caller's argv prefix (uv-aware). */
function spawnLearnerWorker(options: LearnerWorkerOptions): LearnerWorkerHandle {
  const argv = [...(options.argvPrefix ?? []), "-u", "-m", "learning.worker"];
  const env: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    PYTHONPATH: pythonPathFor(options.runtimeDir, options.env ?? process.env),
    PYTHONUNBUFFERED: "1",
    KERAS_BACKEND: (options.env ?? process.env).KERAS_BACKEND ?? "torch",
  };
  const child: ChildProcessWithoutNullStreams = spawn(options.command, argv, {
    cwd: options.cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let dead = false;
  let stderrTail = "";
  let onLine: (line: string) => void = () => {};
  let onExit: (reason: string) => void = () => {};
  let buffer = "";

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf(LF);
    while (index !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line !== "") onLine(line);
      index = buffer.indexOf(LF);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-2000);
  });
  child.stdin.on("error", () => {
    dead = true;
  });
  child.on("error", (error: Error) => {
    dead = true;
    onExit(error.message || "spawn failed");
  });
  child.on("exit", () => {
    dead = true;
    onExit(stderrTail.trim() === "" ? "worker exited" : stderrTail.trim());
  });
  // A warm worker must never keep the host process alive.
  child.unref();

  return {
    get dead() {
      return dead;
    },
    write(line: string) {
      try {
        child.stdin.write(line + LF);
      } catch {
        dead = true;
        onExit("worker stdin closed");
      }
    },
    onLine(cb: (line: string) => void) {
      onLine = cb;
    },
    onExit(cb: (reason: string) => void) {
      onExit = cb;
    },
    dispose() {
      dead = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone — nothing to reap.
      }
    },
  };
}

/**
 * Create a channel. Policy: lazy spawn, strictly one request in flight (correlated line for line),
 * timeout poisons the worker, abort releases the slot without killing it, protocol noise fails that
 * request only. Stale lines from a superseded worker are dropped. Workers are partitioned by
 * `lane` so the background recommend lane can never block the record-turn lane.
 */
export function createLearnerChannel(opts: LearnerChannelOptions = {}): LearnerTurnChannel {
  const options = resolveOptions(opts);
  let worker: LearnerWorkerHandle | null = null;
  let pending: {
    resolve: (value: LearnerChannelResult) => void;
    timer: NodeJS.Timeout;
    cleanup: () => void;
  } | null = null;
  let busy = false;
  const waiting: Array<() => void> = [];

  const pump = (): void => {
    if (busy) return;
    const next = waiting.shift();
    if (!next) return;
    busy = true;
    next();
  };

  const settle = (value: LearnerChannelResult, mode: "release" | "poison"): void => {
    const current = pending;
    if (!current) return;
    pending = null;
    clearTimeout(current.timer);
    current.cleanup();
    if (mode === "poison") {
      if (worker) worker.dispose();
      worker = null;
    }
    current.resolve(value);
    busy = false;
    pump();
  };

  const ensureWorker = (): LearnerWorkerHandle => {
    if (worker && !worker.dead) return worker;
    const spawned = options.spawnWorker(options);
    worker = spawned;
    spawned.onLine((line) => {
      // Drop lines from a superseded worker: after poison + respawn, a buffered
      // line from the dead child must never resolve the next request.
      if (worker !== spawned) return;
      settle(decodeLearnerResponse(line), "release");
    });
    spawned.onExit((reason) => {
      if (worker !== spawned) return;
      const detail = reason.startsWith("worker exited") ? reason : `worker exited: ${reason}`;
      settle({ ok: false, reason: detail }, "poison");
      worker = null;
    });
    return spawned;
  };

  const run = (
    request: LearnerRequest,
    timeoutMs: number | undefined,
    signal: AbortSignal | undefined,
  ): Promise<LearnerChannelResult> =>
    new Promise<LearnerChannelResult>((resolve) => {
      const handle = ensureWorker();
      const timer = setTimeout(
        () => settle({ ok: false, reason: "timeout" }, "poison"),
        Math.max(1, timeoutMs ?? options.defaultTimeoutMs),
      );
      timer.unref?.();
      // RF-NARR-REG: an aborted request POISONS the worker. Releasing the slot
      // while the worker keeps running the abandoned job makes the NEXT request
      // queue behind that abandoned work (one request in flight per channel) —
      // exactly the "an aborted recommend makes the next request wait" defect.
      // Poisoning disposes the worker, so the next request spawns a fresh one.
      const onAbort = (): void => settle({ ok: false, reason: "aborted" }, "poison");
      signal?.addEventListener("abort", onAbort, { once: true });
      const cleanup = (): void => signal?.removeEventListener("abort", onAbort);
      pending = { resolve, timer, cleanup };
      handle.write(encodeLearnerRequest(request));
    });

  return {
    request(request, callOpts = {}) {
      // Kick the first request synchronously: the worker is spawned lazily, but "lazily" must not
      // mean "one microtask later", or a caller could observe an empty pipe after a completed call.
      return new Promise<LearnerChannelResult>((resolve) => {
        const start = (): void => {
          if (callOpts.signal?.aborted) {
            resolve({ ok: false, reason: "aborted" });
            busy = false;
            pump();
            return;
          }
          void run(request, callOpts.timeoutMs, callOpts.signal).then(resolve);
        };
        waiting.push(start);
        pump();
      });
    },
    dispose() {
      // Always kill the worker, even with nothing pending: otherwise an
      // abandoned job keeps running after its caller stopped waiting.
      try {
        if (worker) worker.dispose();
      } catch {
        /* already gone */
      }
      worker = null;
      settle({ ok: false, reason: "disposed" }, "poison");
    },
  };
}

/** One warm channel per interpreter identity: later turns reuse the same child. */
const channels = new Map<string, LearnerTurnChannel>();

function channelKey(options: LearnerWorkerOptions): string {
  return [options.command, (options.argvPrefix ?? []).join(" "), options.runtimeDir, options.cwd, options.lane ?? ""].join("\u0000");
}

/** Resolve (or create) the session-wide channel for this interpreter/project pair. */
export function learnerChannelFor(options: LearnerWorkerOptions): LearnerTurnChannel {
  const key = channelKey(options);
  const existing = channels.get(key);
  if (existing) return existing;
  const created = createLearnerChannel(options);
  channels.set(key, created);
  return created;
}

/** Kill every warm worker (session teardown, tests). Idempotent. */
export function resetLearnerChannelForTests(): void {
  for (const channel of channels.values()) channel.dispose?.();
  channels.clear();
}

let exitHookInstalled = false;
/** Never leave an orphan interpreter behind when the host exits. */
export function installLearnerChannelExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => resetLearnerChannelForTests());
}
