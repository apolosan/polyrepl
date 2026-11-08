// RF-78 (plan §4.2, docs/JUPYTER_PYTHON_REPL_DEVELOPMENT_PLAN.md): the
// InterpreterBackend adapter normalizes the per-language contracts of a REPL
// session — discovery, spawn shape, preamble, snapshot serialization, and the
// [ENV] line. LuaBackend keeps the legacy behavior; PythonBackend (M3b) maps
// the same seams onto the PYREPL bridge (option B, §4.4).
export interface BackendDiscovery {
  /** Resolved executable (path or PATH name). */
  bin: string;
  /** Static version hint; "" when the version is only known at runtime. */
  version: string;
  /** M3b: full spawn arguments for the discovered executable (optional; Lua
   *  uses the static spawnArgs() instead). */
  args?: string[];
}
export interface GlobalsInput {
  projectRoot: string;
  execPath: string;
  bridgePath: string;
  helpersDir: string;
  /** M3b: python source dir (src/python) — used by PythonBackend only. */
  pythonSrcDir?: string;
}
/** M3b: python spawn context — bridge script + kernel dir (kernelDir owns the connection file). */
export interface SpawnCtx {
  pythonSrcDir?: string;
  bridgePath?: string;
  projectRoot?: string;
  kernelDir?: string;
}
export interface PreambleOpts {
  projectRoot: string;
  /** M3b: python source dir for the serializer module import. */
  pythonSrcDir?: string;
  helpersDir?: string;
  /** Backend version (passed to the preamble template). */
  version?: string;
}
export interface RestoreOpts {
  pythonSrcDir?: string;
  /** M3b2 (RF-93/94): canonical JSON exchange file to merge after the native restore. */
  jsonPath?: string;
  /** M3b2: json.mtime > native.mtime — JSON wins same-key conflicts. */
  jsonWins?: boolean;
}
export interface DumpOpts {
  /** M3b2 (RF-93): canonical JSON exchange file written after the native dump. */
  jsonPath?: string;
}
export interface DiscoverOpts {
  overrideBin?: string;
  /** RF-NARR-RES-05 round-2: abort-binding for the learner resolution probe —
   *  an aborted in-job resolution SIGKILLs the uv probe child instead of
   *  leaving it running past the turn (the MCP-regression ENOTEMPTY). */
  signal?: AbortSignal;
  /** Injectable probe (tests) — mirrors interpreter.ts semantics (Lua). */
  probe?: () => Promise<Record<string, boolean>>;
  /** M3b: python discovery options. */
  projectRoot?: string;
  fakeBridge?: string;
  pythonProbe?: () => Promise<{ bin: string; version: string; args: string[]; mode: string } | null>;
  /** Path candidates (Julia/Lisp/SBCL/LuaJIT discovery). */
  paths?: string[];
  /** Probe timeout in ms (default 2000). */
  probeTimeoutMs?: number;
}
export interface InterpreterBackend {
  readonly language: "lua" | "python" | "js" | "julia" | "lisp" | "shell";
  discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
  /** Args appended to the interpreter binary at spawn. */
  /** Args appended to the interpreter binary at spawn; python needs the bridge script + kernel dir (ctx). */
  spawnArgs(discovery?: BackendDiscovery, ctx?: SpawnCtx): string[];
  /** Session bootstrap Lua/Python source (state root, dump fn, yield hooks). */
  preamble(opts?: PreambleOpts): string;
  /** One physical chunk defining the per-project runtime globals. */
  buildGlobalsChunk(opts: GlobalsInput): string;
  /** Wraps the pure helpers source into a load-and-call chunk with a safe fence. */
  helpersLoadChunk(helpersSource: string): string;
  /** One physical line executing `code` with the turn nonce (sentinel / bridge CMD). */
  buildTurnChunk(code: string, nonce: string): string;
  /** First-stage chunk for host-call turns (RF-13); Lua-only semantics otherwise. */
  buildHostCallTurnChunk(script: string, nonce: string): string;
  /** Resume chunk feeding the host answer back (RF-13 / RF-88). */
  buildHostResumeChunk(result: string, nonce: string): string;
  /** Snapshot file name inside .agent/snapshots (e.g. "agent_state.lua"). */
  snapshotFileName(): string;
  /** Lua/Python source snippet restoring AGENT_STATE from the snapshot file. */
  restoreSnippet(snapshotPath: string, nonce: string, opts?: RestoreOpts): string;
  /**
   * RF-XLANG-03: optional snippet merging canonical-map keys that appeared
   * AFTER the session booted (pooled sessions). Implementations MUST only fill
   * missing keys so the session's own state always wins; a missing method
   * means the backend has no mid-session refresh (Lua/Python respawn per turn).
   */
  sharedRefreshSnippet?(jsonPath: string): string;
  /** Serializer snippet persisting AGENT_STATE to the snapshot file. */
  dumpSnippet(snapshotPath: string, nonce: string, opts?: DumpOpts): string;
  /** Snippet producing the one-shot [HELPERS] catalog text (RET channel). */
  catalogSnippet(): string;
  /** [ENV] line rendered for this language. */
  envLine(info: { version: string; bin: string; polyrepl: string; kernel?: string; jc?: string; zmq?: string }): string;
}

