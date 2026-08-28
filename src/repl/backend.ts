// RF-78 (plan §4.2, docs/JUPYTER_PYTHON_REPL_DEVELOPMENT_PLAN.md): the
// InterpreterBackend adapter normalizes the per-language contracts of a REPL
// session — discovery, spawn shape, preamble, snapshot serialization, and the
// [ENV] line. LuaBackend is the current (only) implementation; the Jupyter
// Python backend lands in M3b behind the same interface.
export interface BackendDiscovery {
  /** Resolved executable (path or PATH name). */
  bin: string;
  /** Static version hint; "" when the version is only known at runtime. */
  version: string;
}
export interface GlobalsInput {
  projectRoot: string;
  execPath: string;
  bridgePath: string;
  helpersDir: string;
}
export interface DiscoverOpts {
  overrideBin?: string;
  /** Injectable probe (tests) — mirrors interpreter.ts semantics. */
  probe?: () => Promise<Record<string, boolean>>;
}
export interface InterpreterBackend {
  readonly language: "lua" | "python";
  discover(opts?: DiscoverOpts): Promise<BackendDiscovery>;
  /** Args appended to the interpreter binary at spawn. */
  spawnArgs(): string[];
  /** Session bootstrap Lua/Python source (state root, dump fn, yield hooks). */
  preamble(): string;
  /** One physical chunk defining the per-project runtime globals. */
  buildGlobalsChunk(opts: GlobalsInput): string;
  /** Wraps the pure helpers source into a load-and-call chunk with a safe fence. */
  helpersLoadChunk(helpersSource: string): string;
  /** Snapshot file name inside .agent/snapshots (e.g. "agent_state.lua"). */
  snapshotFileName(): string;
  /** Lua/Python source snippet restoring AGENT_STATE from the snapshot file. */
  restoreSnippet(snapshotPath: string, nonce: string): string;
  /** Serializer snippet persisting AGENT_STATE to the snapshot file. */
  dumpSnippet(snapshotPath: string, nonce: string): string;
  /** [ENV] line rendered for this language. */
  envLine(info: { version: string; bin: string; luarepl: string }): string;
}
