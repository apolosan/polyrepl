// RF-2015 (JS surface) / RNF-2011: resolve the PYTHON interpreter that carries the
// unsupervised-learning dependencies for the JSREPL learner CLI.
//
// Why this module exists: the shared invoker in `learning-v3.ts` builds
// `[...argvPrefix, "-m", "learning.recommend", ...]` — a PYTHON module invocation.
// PYREPL feeds it `session.interpreterBin`, which for the Python backend is the
// interpreter that carries the learning deps (uv/python3). The JS backend resolves
// `node` instead (JsBackend.spawnArgs returns []), so forwarding the JS session
// interpreter built `node -m learning.recommend ...` and every JS turn's
// capture -> AE encode -> store -> cluster/kNN -> recommend pass died silently.
//
// Pattern: Adapter (the JS surface adapts to the Python learner through the same
// RF-79 discovery the PythonBackend already owns) + Lazy Initialization with a
// per-project-root memo (the discovery probes real imports and must not repeat
// every turn) + Fallback (an unresolved Python yields NO pythonBin, so
// `resolveLearnerCommand` keeps its documented PYREPL_PYTHON -> python3 chain).
import { PythonBackend } from "./backend-python.js";
import { stopConsolidationsForTests } from "./learning-telemetry.js";

/** RF-79 discovery shape narrowed to what the learner CLI needs. */
export interface LearnerPythonDiscovery {
  bin: string;
  version: string;
  args: string[];
}

/** RF-2015: interpreter + argv prefix, exactly the pair `resolveLearnerCommand` consumes. */
export interface LearnerPythonCommand {
  command: string;
  argvPrefix: string[];
}

export interface LearnerPythonOptions {
  /** DI seam (mirrors `LearnerExecute` and the `spawner` seam in session-hooks). */
  discover?: () => Promise<LearnerPythonDiscovery>;
  /** RNF-2011: failure sink — the caller journals it. Never throws. */
  onDegrade?: (reason: string) => void;
}

/** RNF-JSL-02: one discovery per project root; `undefined` is a cached miss. */
const cache = new Map<string, LearnerPythonCommand | undefined>();

/** RF-2015: test isolation — drop every memoized resolution. */
export function resetLearnerPythonCacheForTests(): void {
  stopConsolidationsForTests();
  cache.clear();
}

/**
 * RF-JSL-05: a JS interpreter can never run `-m learning.recommend`.
 * Flags bare `node`, `nodejs`, absolute paths to either, and versioned/suffixed
 * names (`node24`, `node-24`) — the shapes a PATH or provider override may yield.
 */
export function isJsInterpreterBinary(bin: string): boolean {
  const base = String(bin ?? "").split("/").pop() ?? "";
  if (base === "") return false;
  return base === "node" || base === "nodejs" || base.startsWith("node") && /[0-9.-]/.test(base.slice(4));
}

function defaultDiscover(
  projectRoot: string,
  signal?: AbortSignal,
): () => Promise<LearnerPythonDiscovery> {
  return async () => {
    // RF-NARR-RES-05 round-2: the resolution may be aborted (test teardown) —
    // the signal cancels the uv probe chain instead of leaving it running.
    const discovery = await new PythonBackend().discover({ projectRoot, ...(signal !== undefined ? { signal } : {}) });
    return { bin: discovery.bin, version: discovery.version, args: discovery.args ?? [] };
  };
}

/**
 * RF-2015: resolve the learner interpreter for the JS surface.
 *
 * Returns `{ command, argvPrefix }` or `undefined`. RNF-2011: never throws — a
 * discovery failure is reported through `onDegrade` and degrades to the
 * documented fallback so a turn is never broken by learning infrastructure.
 */
export async function resolveLearnerPython(
  projectRoot: string,
  opts: LearnerPythonOptions = {},
  signal?: AbortSignal,
): Promise<LearnerPythonCommand | undefined> {
  if (cache.has(projectRoot)) return cache.get(projectRoot);
  const discover = opts.discover ?? defaultDiscover(projectRoot, signal);
  let resolved: LearnerPythonCommand | undefined;
  try {
    const found = await discover();
    if (!found || !found.bin) {
      opts.onDegrade?.("empty python discovery result");
    } else if (isJsInterpreterBinary(found.bin)) {
      opts.onDegrade?.(`refused JS interpreter "${found.bin}" as the learner runtime`);
    } else {
      resolved = { command: found.bin, argvPrefix: [...(found.args ?? [])] };
    }
  } catch (err) {
    opts.onDegrade?.(err instanceof Error ? err.message : String(err));
  }
  cache.set(projectRoot, resolved);
  return resolved;
}

/**
 * RF-2006 / RF-2007: the `LearnerCliOptions` fragment for this project root.
 * An unresolved Python yields `{}`, which keeps the invoker's own fallback.
 */
export async function learnerCliOptionsFor(
  projectRoot: string,
  opts: LearnerPythonOptions = {},
  signal?: AbortSignal,
): Promise<{ pythonBin?: string; argvPrefix?: string[] }> {
  const resolved = await resolveLearnerPython(projectRoot, opts, signal);
  if (!resolved) return {};
  return { pythonBin: resolved.command, argvPrefix: resolved.argvPrefix };
}
