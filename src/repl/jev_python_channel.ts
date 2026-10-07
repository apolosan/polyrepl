// src/repl/jev_python_channel.ts
//
// RF-typesafeai-any-repl (bug: "Jev unavailable: empty_output" / "no_kernel" outside PYREPL).
// Every Jev hook (score provider, reflection gate, escalation, fan-out rerank, citation check)
// transports its request as a PYTHON snippet. Until this module that snippet was executed by
// whichever kernel the ACTIVE REPL owned, so only PYREPL could run it:
//   - JSREPL  -> node evaluated Python source -> syntax error / empty capture -> "empty_output"
//   - LUAREPL -> no kernel at all              -> "no_kernel"
// The channel gives all three REPLs ONE Python execution lane, so the Jev path no longer depends
// on the language the user happens to be typing in.
//
// Design patterns (D6):
//   - Adapter   : exposes the kernel shape the Jev hooks expect (execute(code) -> stdout)
//   - Gateway   : hides the interpreter transport (persistent child + JSON-lines protocol)
//   - Singleton : one warm interpreter per session (RNF-typesafeai-channel-warm); importing the
//                 real helpers package costs seconds cold, so a per-turn spawn is not an option
//   - Recovery  : a dead, spawned-broken or timed-out child is poisoned and respawned lazily
//
// Contract: execute(code, timeoutMs?) -> Promise<string> — NEVER throws, NEVER rejects.
//   success           -> the snippet stdout (the payload the caller parses)
//   snippet failure   -> JSON.stringify({ error: "TypeError: ..." })
//   transport failure -> JSON.stringify({ error: "timeout" | "<spawn message>" | degraded notice })
//
// Reference:
//   src/repl/jev_score_provider.ts — builds the snippet this channel runs
//   src/repl/extension-root.ts     — python binary + runtime dir resolution (RF-660..RF-664)
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  SPAWN_DEGRADED_NOTICE,
  resolvePythonBin,
  resolveRuntimeDir,
} from "./extension-root.js";

/** Kernel-shaped surface consumed by every Jev hook (score provider, gate, escalate, rerank). */
export interface JevPythonChannel {
  execute: (code: string, timeoutMs?: number) => Promise<string>;
}

export interface JevPythonChannelOptions {
  /** Interpreter override; defaults to PYREPL_PYTHON, else the historical "python3". */
  pythonBin?: string;
  /** Directory that must contain `helpers/` for PYTHONPATH; defaults to dist/python | src/python. */
  runtimeDir?: string;
  /** Child working directory; defaults to the host cwd. */
  cwd?: string;
  /** Base environment; defaults to process.env (where the credential loader publishes the key). */
  env?: NodeJS.ProcessEnv;
  /** Per-call timeout used when the caller does not pass one. */
  defaultTimeoutMs?: number;
}

/** Same budget the REPL kernels use for a turn. */
export const DEFAULT_JEV_TIMEOUT_MS = 30000;

/** Protocol line separator, built without a source escape so the module stays backslash-free. */
const LF = String.fromCharCode(10);

/** Worker bootstrap: one JSON request per line in, one JSON response per line out. The snippet
 *  stdout is captured in memory, so a noisy snippet can never corrupt the protocol stream. */
const WORKER_SOURCE = [
  "import io, json, sys",
  "",
  "def _respond(payload):",
  "    print(json.dumps(payload), flush=True)",
  "",
  "for line in sys.stdin:",
  "    line = line.strip()",
  "    if not line:",
  "        continue",
  "    try:",
  "        request = json.loads(line)",
  "    except Exception:",
  "        continue",
  '    if request.get("op") == "exit":',
  "        break",
  '    code = request.get("code")',
  "    if not isinstance(code, str):",
  '        _respond({"ok": False, "error": "bad_request"})',
  "        continue",
  "    buffer = io.StringIO()",
  "    real_stdout = sys.stdout",
  "    sys.stdout = buffer",
  "    try:",
  '        exec(compile(code, "<jev-snippet>", "exec"), {"__name__": "__jev__"})',
  "        sys.stdout = real_stdout",
  '        _respond({"ok": True, "stdout": buffer.getvalue()})',
  "    except BaseException as exc:",
  "        sys.stdout = real_stdout",
  '        _respond({"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})',
].join(LF);

interface ResolvedOptions {
  pythonBin: string;
  runtimeDir: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  defaultTimeoutMs: number;
}

interface WorkerHandle {
  request: (code: string, timeoutMs: number) => Promise<string>;
  dispose: () => void;
  readonly dead: boolean;
}

function errorJson(message: string): string {
  return JSON.stringify({ error: message });
}

function resolveOptions(opts: JevPythonChannelOptions): ResolvedOptions {
  return {
    pythonBin: opts.pythonBin ?? resolvePythonBin() ?? "python3",
    runtimeDir: opts.runtimeDir ?? resolveRuntimeDir(),
    cwd: opts.cwd ?? process.cwd(),
    env: opts.env ?? process.env,
    defaultTimeoutMs: opts.defaultTimeoutMs ?? DEFAULT_JEV_TIMEOUT_MS,
  };
}

/** PYTHONPATH that makes `from helpers import jev_score` resolve inside the worker (RF-79 chain). */
function pythonPathFor(runtimeDir: string, env: NodeJS.ProcessEnv): string {
  const existing = typeof env.PYTHONPATH === "string" ? env.PYTHONPATH : "";
  return existing === "" ? runtimeDir : runtimeDir + ":" + existing;
}

/** Translate one protocol line into the string the callers expect. */
function translateLine(line: string): string {
  let payload: unknown;
  try {
    payload = JSON.parse(line);
  } catch {
    return errorJson("malformed_worker_response");
  }
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (record.ok === true && typeof record.stdout === "string") return record.stdout;
    if (typeof record.error === "string" && record.error !== "") return errorJson(record.error);
  }
  return errorJson("malformed_worker_response");
}

function createWorker(options: ResolvedOptions): WorkerHandle {
  const child: ChildProcessWithoutNullStreams = spawn(
    options.pythonBin,
    ["-u", "-c", WORKER_SOURCE],
    {
      cwd: options.cwd,
      env: {
        ...options.env,
        PYTHONPATH: pythonPathFor(options.runtimeDir, options.env),
        PYTHONUNBUFFERED: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let buffer = "";
  let stderrTail = "";
  let dead = false;
  let pending: { resolve: (value: string) => void; timer: NodeJS.Timeout } | null = null;

  const settle = (value: string): void => {
    const current = pending;
    if (!current) return;
    pending = null;
    clearTimeout(current.timer);
    current.resolve(value);
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf(LF);
    while (index !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line !== "") settle(translateLine(line));
      index = buffer.indexOf(LF);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-2000);
  });
  // A dying child must never surface as an unhandled stream error in the host.
  child.stdin.on("error", () => {
    dead = true;
  });
  child.on("error", (error: Error) => {
    dead = true;
    settle(errorJson(error.message || "spawn failed"));
  });
  child.on("exit", () => {
    dead = true;
    settle(errorJson(stderrTail.trim() === "" ? "worker exited" : stderrTail.trim()));
  });
  // Never keep the host process alive on behalf of a warm worker: the process "exit" hook
  // installed by createJevPythonChannel() stops it, and vitest/CLI shutdown stays fast.
  child.unref();

  return {
    get dead(): boolean {
      return dead;
    },
    request(code: string, timeoutMs: number): Promise<string> {
      if (dead) return Promise.resolve(errorJson("worker unavailable"));
      return new Promise<string>((resolve) => {
        const timer = setTimeout(() => {
          pending = null;
          dead = true;
          try {
            child.kill("SIGKILL");
          } catch {
            // Already gone — nothing to reap.
          }
          resolve(errorJson("timeout"));
        }, timeoutMs);
        pending = { resolve, timer };
        try {
          child.stdin.write(JSON.stringify({ code }) + LF);
        } catch (error) {
          clearTimeout(timer);
          pending = null;
          dead = true;
          resolve(errorJson(String((error as Error).message || error)));
        }
      });
    },
    dispose(): void {
      dead = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    },
  };
}

/** The session-wide warm worker (Singleton). Serialization is process-wide too: one request at
 *  a time on the wire, so two channels can never interleave frames on the same interpreter. */
let shared: WorkerHandle | null = null;
let requestChain: Promise<unknown> = Promise.resolve();
let exitHookInstalled = false;

/** Kill the warm worker (session teardown, credential/env change, tests). Idempotent. */
export function resetJevPythonChannel(): void {
  if (shared) {
    shared.dispose();
    shared = null;
  }
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => resetJevPythonChannel());
}

/** Create a Jev Python channel. All channels share ONE warm interpreter (RNF-typesafeai-channel-warm). */
export function createJevPythonChannel(opts: JevPythonChannelOptions = {}): JevPythonChannel {
  const options = resolveOptions(opts);
  return {
    execute(code: string, timeoutMs?: number): Promise<string> {
      const task = async (): Promise<string> => {
        if (options.runtimeDir === "") return errorJson(SPAWN_DEGRADED_NOTICE);
        if (!shared || shared.dead) {
          installExitHook();
          shared = createWorker(options);
        }
        return await shared.request(code, timeoutMs ?? options.defaultTimeoutMs);
      };
      const settled = requestChain.then(task, task);
      requestChain = settled.then(
        () => undefined,
        () => undefined,
      );
      return settled;
    },
  };
}
