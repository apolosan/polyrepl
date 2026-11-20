// Persistent REPL session: spawn of the pure Lua interpreter in -i mode,
// per-turn sentinel protocol, Memento snapshot/restore (RF-03),
// SIGKILL timeout (RNF-02), and automatic re-spawn with restore (RNF-04).
// M3b: the same session drives the PYREPL bridge (Python/Jupyter) through the
// InterpreterBackend seam — line protocol, message classification and
// process-group kill semantics are backend-aware while Lua stays byte-identical.
// USER DECISION (2026-08-26): no rep.lua/luarepl — active interpreter is direct.
import { t } from "../i18n/index.js";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { LuaBackend } from "./backend-lua.js";
import type { BackendDiscovery, HostInjectedBackend, InterpreterBackend } from "./backend.js";
import { requireHostInjected } from "./backend.js";
import { parseSentinelLine, randomNonce, stripReplNoise } from "./protocol.js";
import {
  buildCmdShutdown,
  parseBridgeLine,
  type BootInfo,
  type BridgeLine,
} from "./jupyter-wire.js";
import { classifyMessage, renderTurn } from "./jupyter-parser.js";
import { MirrorStore } from "../clm/mirror-store.js";
import { isClmEnabled } from "../clm/config.js";
import { isTurnPromoted } from "./async-mode.js";
export interface SessionOptions {
  projectRoot: string;
  luaBin?: string;
  /** RF-78: injected interpreter backend (defaults to LuaBackend). */
  backend?: InterpreterBackend;
}
export interface SnapshotInfo {
  path: string;
  bytes: number;
  keyCount: number;
  keys: string[];
}
export interface ExecuteOptions {
  timeoutMs: number;
  /** RF-09: abort interrupts the turn immediately (kills the subprocess). */
  signal?: AbortSignal;
}
export type TurnResult =
  | {
    ok: true;
    output: string;
    returns: string[];
    /** presente quando o turno pausou em yield aguardando o host (RF-13) */
    hostReq?: { kind: string; prompt: string };
  }
  | {
    ok: false;
    error: string;
    output: string;
    /** RF-FIX-LIB-05: policy discriminator for timeout responses. */
    details?: { policy: "graceful" | "hard" };
  };
export class ReplSession {
  private child: ChildProcess | null = null;
  /** Spawn failure (missing interpreter / uv not on PATH) — surfaced, never uncaught. */
  private spawnError: string | null = null;
  private leftover = "";
  private firstReadDone = false;
  private killedByUser = false;
  private echoSkipped = false;
  private pendingEchoLine = "";
  /** M3b: cached discovery result — respawns reuse it (no re-probe cost). */
  private discovery: BackendDiscovery | null = null;
  /** M3b: structured bridge lines of the ACTIVE python turn. */
  private pyBridgeLines: BridgeLine[] = [];
  /** M3b: async bridge notices collected across turns (kernel lifecycle). */
  private pyNotices: string[] = [];
  /** M3b: set when the bridge reports a kernel restart — next turn restores state. */
    pythonKernelRestarted = false;
  /** M3b: notice prepended to the next ok turn output after a restart. */
  private pendingPythonNotice = "";
  private pythonSrcDir: string = "";
  // P-02: per-session kernel directory where bridge.stderr.log and other
  // per-project artifacts live. Set during construction; may be undefined
  // when the session is created without a per-root kernel hash.
  public kernelDir?: string;
  /** RF-W2: live mirror of the session's CLM context. Constructed on start() when
   *  POLYREPL_CLM is enabled; cleaned up on kill(). Always null when CLM is off. */
  public mirrorStore: MirrorStore | null = null;
  /** M3b: set after the first python turn completes — guards the kernel-warm prewarm (RF-82). */
  private prewarmed = false;
  public runtimeVersion = "";
  /** M3b: python boot info surfaced by the bridge (RF-80/[ENV]). */
  public pyBoot: BootInfo | null = null;
  /** Binário do interpretador resolvido (rótulo [ENV] verídico). */
  public interpreterBin = "";
  /** RF-2015: [bin, ...discoveryArgs] — the learner CLI must run under THIS interpreter. */
  get interpreterArgv(): string[] {
    if (!this.interpreterBin) return [];
    const args = (this.discovery as { args?: string[] } | null)?.args ?? [];
    return [this.interpreterBin, ...args];
  }
  public agentVersion = 1;
  /**
   * RF-SEAM-03: the host-injected view of the backend. `ReplSession` pushes its
   * own preamble/restore/dump source, so a protocol-owning backend (Julia, SBCL)
   * is rejected here instead of receiving a Lua preamble and hanging on a
   * sentinel the bridge will never emit.
   */
  private readonly host: HostInjectedBackend;
  constructor(
    public readonly projectRoot: string,
    /** RF-78: backend seam — the default is the pure Lua interpreter. */
    public readonly backend: InterpreterBackend = new LuaBackend(),
  ) {
    this.host = requireHostInjected(backend);
  }
  /** Canonical factory (AGENTS.md §5 RF-03 pattern): session ready, snapshot restored.
   *  RF-FACTORY-01: the injected backend MUST reach the constructor — drop it and the
   *  factory silently hands every caller a Lua session (the historical defect). */
  static async start(opts: Partial<SessionOptions> & { projectRoot: string }): Promise<ReplSession> {
    const session = new ReplSession(opts.projectRoot, opts.backend);
    await session.start(opts);
    return session;
  }
  /** RF-SEAM-01: live interpreter pid (process-group leader); undefined when dead. */
  get pid(): number | undefined {
    return this.child?.pid;
  }
  get snapshotPath(): string {
    return path.join(this.projectRoot, ".agent", "snapshots", this.backend.snapshotFileName());
  }
  /** RF-95: canonical JSON snapshot path — the cross-REPL bridge. Same file for both
   *  luarepl and pyrepl so a key written under one is readable from the other. */
  get jsonPath(): string {
    return path.join(this.projectRoot, ".agent", "snapshots", "agent_state.json");
  }
  /** RF-08/RNF-04: resolves the interpreter, spawns it, installs the preamble.
   *  M3b: python spawns run detached (own process group), sanitized env (RNF-25),
   *  cwd = project root — the kernel the bridge launches inherits both. */
  async start(opts: Partial<SessionOptions> = {}): Promise<void> {
    this.killedByUser = false;
    // RF-79 / D21: the override that reaches `discover()` must be the one the ACTIVE backend
    // understands — `PYREPL_PYTHON` for python, `LUAREPL_LUA` otherwise. Threading only
    // `LUAREPL_LUA` made a broken PYREPL_PYTHON invisible: discovery silently fell through to
    // uv/system python3, the boot "succeeded" and the RF-79 failure never rejected.
    // An explicit `opts.luaBin` (restart(), tests) still wins over the environment.
    const envBin = this.backend.language === "python" ? process.env.PYREPL_PYTHON : process.env.LUAREPL_LUA;
    const trimmedEnvBin = typeof envBin === "string" ? envBin.trim() : "";
    const overrideBin = opts.luaBin ?? (trimmedEnvBin === "" ? undefined : trimmedEnvBin);
    const interp = this.discovery ?? (await this.backend.discover({ overrideBin, projectRoot: this.projectRoot }));
    if (!this.discovery) this.discovery = interp;
    const isPy = this.backend.language === "python";
    const isJs = this.backend.language === "js";
    this.interpreterBin = interp.bin;
    // Asset dirs: dist/* in production (built from src/*), src/* under tests.
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const luaDir = path.resolve(moduleDir, "..", "lua");
    const pyDir = path.resolve(moduleDir, "..", "python");
    // RF-795: jsDir hosts bridge.mjs for the JSREPL subprocess launcher.
    const jsDir = path.resolve(moduleDir, "..", "js");
    const helpersDir = path.join(isPy ? pyDir : luaDir, "helpers") + "/";
    if (isPy) this.pythonSrcDir = pyDir;
    // P-02: kernelDir for per-project stderr capture.
    this.kernelDir = isPy
      ? path.join(this.projectRoot, ".agent", "kernels", hashRoot(this.projectRoot))
      : undefined;
    // M3b fix: install process.on('exit') safety net once — SIGKILL any tracked
    // python group pid so an orphaned bridge/kernel cannot outlive the REPL
    // process (e.g. on uncaught exception / SIGINT mid-turn).
    ReplSession.installExitGuard();
    // P-02 + P-08: capture bridge stderr to a per-project log file when
    // POLYREPL_BRIDGE_STDERR=1 is set. Default off on Windows. When unset,
    // preserve the M3b "discard rather than undrained pipe" behavior.
    const stderrEnabled =
      isPy &&
      process.env.POLYREPL_BRIDGE_STDERR === "1" &&
      process.platform !== "win32";
    const stderrPath = stderrEnabled
      ? path.join(
          this.kernelDir ?? path.join(this.projectRoot, ".agent", "kernels"),
          "bridge.stderr.log",
        )
      : undefined;
    const stderrFd = stderrPath ? fs.openSync(stderrPath, "w") : undefined;
    const spawnOpts: Parameters<typeof spawn>[2] = isPy
      ? {
          stdio: ["pipe", "pipe", stderrFd ?? "ignore"] as const, // P-02: stderrFd when flag set, else M3b ignore
          detached: true,
          cwd: this.projectRoot,
          env: pythonEnv(),
        }
      : {
          stdio: ["pipe", "pipe", "pipe"] as const,
          detached: true, // M3b fix: Lua also runs detached for process-group kill parity
          cwd: this.projectRoot,
        };
    const child = isPy
      ? spawn(
          interp.bin,
          this.backend.spawnArgs(interp, {
            bridgePath: path.join(pyDir, "bridge.py"),
            projectRoot: this.projectRoot,
            kernelDir: path.join(this.projectRoot, ".agent", "kernels", hashRoot(this.projectRoot)),
          }),
          spawnOpts,
        )
      : isJs
        ? spawn(interp.bin, [path.join(jsDir, "bridge.mjs")], spawnOpts) // RF-795: JSREPL launches the bridge directly
        : spawn(interp.bin, this.backend.spawnArgs(interp), spawnOpts);
    this.child = child;
    this.spawnError = null;
    // A failed spawn (missing interpreter, uv not on PATH) emits "error". Without a
    // handler it escapes as an uncaught exception and can take the host down; the turn
    // must fail with a readable reason instead (RF-79 degrade path).
    child.on("error", (err) => {
      this.spawnError = err instanceof Error ? err.message : String(err);
    });
    child.on("exit", () => {
      if (this.child === child && !this.killedByUser) this.child = null;
    });
    this.leftover = "";
    this.firstReadDone = false;
    this.pyBridgeLines = [];
    this.pythonKernelRestarted = false;
    this.pyBoot = null;
    // Preamble via backend turn chunk => single physical line + own sentinel.
    const initRes = await this.executeRaw(
      this.host.preamble({ projectRoot: this.projectRoot, pythonSrcDir: pyDir, helpersDir }),
      180_000, // M3b: cold uv env + ipykernel first import can take 30-60s
    );
    if (!initRes.ok) throw new Error(`failed to initialise REPL: ${this.spawnError ?? initRes.error}`);
    if (isPy) {
      // Helpers library for python: framework pack imported from disk (M3c lands the packs).
      const globalsChunk = this.host.buildGlobalsChunk({
        projectRoot: this.projectRoot,
        execPath: process.execPath,
        bridgePath: "",
        helpersDir,
        pythonSrcDir: pyDir,
      });
      const gres = await this.executeRaw(globalsChunk, 15_000); // RF-DISPOSE-05: bumped from 5s — loaded suites may exceed 5s when system is busy
      if (!gres.ok) throw new Error(`failed to initialise helpers globals: ${gres.error}`);
      const helpersChunk = this.backend.helpersLoadChunk(pyDir);
      // RF-FIX-LIB-02/03: bumped from 10_000 to 60_000 to absorb cold-start
      // kernel boot (measured up to 27.5 s). `gracefulOnTimeout: true` keeps
      // the bridge alive on a bootstrap timeout so a retry can reuse it.
      const hres = await this.executeRaw(helpersChunk, 60_000, undefined, { gracefulOnTimeout: true });
      if (!hres.ok) throw new Error(`failed to load helpers library: ${hres.error}`);
      const verRes = await this.executeRaw("import sys; print(sys.version.split()[0])", 15_000); // RF-DISPOSE-05: bumped from 5s
      if (verRes.ok && verRes.returns[0]) this.runtimeVersion = verRes.returns[0];
    } else if (isJs) {
      // RF-795: the JS bridge self-loads its helpers pack at boot (RF-799);
      // pushing helpers.lua through it would be a syntax error and loading
      // the pack twice would hit `helper already registered`. Just probe
      // the runtime version.
      const verRes = await this.executeRaw("process.version", 10_000);
      if (verRes.ok && verRes.returns[0]) this.runtimeVersion = verRes.returns[0].replace(/^v/, "");
    } else {
      // Helpers library (RF-33..RF-43): pure-Lua source injected at every spawn.
      // Lives beside dist/repl/session.js -> dist/lua/helpers.lua (and src/lua in tests).
      const helpersSrc = fs.readFileSync(path.join(luaDir, "helpers.lua"), "utf8");
      const bridgePath = "";
      const globalsChunk = this.host.buildGlobalsChunk({
        projectRoot: this.projectRoot,
        execPath: process.execPath,
        bridgePath,
        helpersDir,
      });
      const gres = await this.executeRaw(globalsChunk, 15_000); // RF-DISPOSE-05: bumped from 5s — loaded suites may exceed 5s when system is busy
      if (!gres.ok) throw new Error(`failed to initialise helpers globals: ${gres.error}`);
      const helpersChunk = this.backend.helpersLoadChunk(helpersSrc);
      // RF-FIX-LIB-02/03: bumped from 10_000 to 60_000 + gracefulOnTimeout
      // (Lua branch — mirrors the Python branch above for parity).
      const hres = await this.executeRaw(helpersChunk, 60_000, undefined, { gracefulOnTimeout: true });
      if (!hres.ok) throw new Error(`failed to load helpers library: ${hres.error}`);
      const verRes = await this.executeRaw("return _VERSION", 5000);
      if (verRes.ok && verRes.returns[0]) this.runtimeVersion = verRes.returns[0];
    }
    // RF-03 restore: an existing snapshot is loaded silently (absent = ok)
    if (fs.existsSync(this.snapshotPath) || fs.existsSync(this.jsonPath)) {
      const rn = randomNonce();
      const restoreCode = this.host.restoreSnippet(this.snapshotPath, rn, { pythonSrcDir: this.pythonSrcDir, jsonPath: this.jsonPath, jsonWins: true });
      const chunk = this.backend.buildTurnChunk(restoreCode, rn);
      const res = await this.writeAndCollect(chunk + "\n", 10_000, rn);
      if (!res.ok) throw new Error(`snapshot restore failed: ${res.error}`);
    }
    // RF-W2: construct the live mirror AFTER restore so the directory lives
    // inside the project tree. Construction is fail-soft (never breaks the
    // session) — failures are logged and the session keeps working.
    if (isClmEnabled()) {
      try {
        const baseDir = process.env.POLYREPL_CLM_BASE_DIR ?? path.join(this.projectRoot, ".agent", "clm");
        // RF-W2: ensure the base directory exists; mkdtemp requires it.
        try { fs.mkdirSync(baseDir, { recursive: true }); } catch { /* ignore */ }
        this.mirrorStore = await MirrorStore.create({
          sessionId: process.env.POLYREPL_SESSION_ID ?? `cli-${process.pid}`,
          baseDir,
        });
      } catch (e) {
        console.warn("polyrepl: failed to construct CLM mirror store; continuing without it", e);
        this.mirrorStore = null;
      }
    } else {
      this.mirrorStore = null;
    }
  }
  /** RF-02: executes code in the live process; globals persist across turns. */
  async execute(code: string, opts: ExecuteOptions): Promise<TurnResult> {
    // RF-09/RNF-05: a pre-aborted signal fails immediately, without spawn or execution
    if (opts.signal?.aborted) {
      return { ok: false, error: "turn cancelled by abort signal", output: "" };
    }
    await this.ensureAlive();
    // M3b (RF-86): after a kernel restart the bridge re-created the kernel with
    // empty memory — restore AGENT_STATE from disk before the user turn and
    // surface the interruption notice in [OUTPUT].
    if (this.backend.language === "python" && this.pythonKernelRestarted) {
      this.pythonKernelRestarted = false;
      if (fs.existsSync(this.snapshotPath) || fs.existsSync(this.jsonPath)) {
        const rn = randomNonce();
        const restoreCode = this.host.restoreSnippet(this.snapshotPath, rn, { pythonSrcDir: this.pythonSrcDir, jsonPath: this.jsonPath, jsonWins: true });
        const restoreChunk = this.backend.buildTurnChunk(restoreCode, rn);
        const restore = await this.writeAndCollect(restoreChunk + "\n", 10_000, rn);
        this.pendingPythonNotice = restore.ok
          ? "[notice] kernel restarted — AGENT_STATE restored from disk\n"
          : `[notice] kernel restarted — state restore failed: ${restore.error}\n`;
      } else {
        this.pendingPythonNotice = "[notice] kernel restarted\n";
      }
    }
    const result = await this.executeRaw(code, opts.timeoutMs, opts.signal);
    if (this.pendingPythonNotice && result.ok) {
      (result as { output: string }).output = this.pendingPythonNotice + result.output;
      this.pendingPythonNotice = "";
    }
    return result;
  }
  /**
   * RF-XLANG-03: merge canonical-map keys written by another REPL since this
   * (pooled) session booted. Uses the backend's optional sharedRefreshSnippet;
   * a backend without one (Lua/Python respawn per turn) is a no-op. Runner
   * failures propagate to the caller, which degrades without breaking the turn.
   */
  async refreshSharedState(opts: { timeoutMs?: number } = {}): Promise<void> {
    const snippet = this.backend.sharedRefreshSnippet;
    if (typeof snippet !== "function") return;
    if (!fs.existsSync(this.jsonPath)) return;
    await this.ensureAlive();
    await this.execute(snippet.call(this.backend, this.jsonPath), {
      timeoutMs: opts.timeoutMs ?? 5000,
    });
  }

  /** RNF-03/RF-03: serialises AGENT_STATE to disk; returns dump metadata. */
  async persistSnapshot(opts: ExecuteOptions): Promise<SnapshotInfo> {
    // RF-ASYNC-15: turns that ran after this one already persisted newer state.
    if (isTurnPromoted()) throw new Error("AGENT_STATE dump skipped: turn was promoted to an async job (its state is not merged)");
    await this.ensureAlive();
    fs.mkdirSync(path.dirname(this.snapshotPath), { recursive: true });
    const nonce = randomNonce();
    const code = this.host.dumpSnippet(this.snapshotPath, nonce, { jsonPath: this.jsonPath });
    const chunk = this.backend.buildTurnChunk(code, nonce);
    const res = await this.writeAndCollect(chunk + "\n", opts.timeoutMs, nonce);
    if (!res.ok) throw new Error(`AGENT_STATE dump failed: ${res.error}`);
    const keyCount = Number(res.returns[0] ?? "0");
    const keysJoined = res.returns[1] ?? "";
    const keys = keysJoined.length > 0 ? keysJoined.split(",") : [];
    const bytes = fs.existsSync(this.snapshotPath) ? fs.statSync(this.snapshotPath).size : 0;
    if (keyCount < 0 || bytes === 0) {
      throw new Error(`AGENT_STATE dump failed: io.open returned nil for ${this.snapshotPath}`);
    }
    return { path: this.snapshotPath, bytes, keyCount, keys };
  }
  /** RF-66: one-shot catalog text generated by the helper registry itself. */
  async getHelpersCatalog(timeoutMs = 5000): Promise<string> {
    await this.ensureAlive();
    const res = await this.executeRaw(this.host.catalogSnippet(), timeoutMs);
    if (!res.ok) throw new Error(`helpers catalog query failed: ${res.error}`);
    const raw = res.returns[0] ?? "";
    if (raw.length === 0) throw new Error("helpers catalog query returned no text");
    // RF-94: apply the helpers preamble (SOLID/DRY/YAGNI/... mapping hints)
    // for BOTH languages; previously only Lua got it.
    return getHelpersPreamble(this.backend.language) + "\n\n" + raw;
  }
  /** Kills the process WITHOUT the normal flow — used in resilience tests (RNF-04). */
  simulateCrash(): void {
    if (this.child?.pid) {
      this.killGroup(this.child.pid, "SIGKILL");
    } else {
      this.child?.kill("SIGKILL");
    }
    this.child = null;
  }
  /** M3b fix (orphan guard): track the active terminate Promise + a defensive
   *  process.on('exit') handler that SIGKILLs the recorded group pid on
   *  process shutdown — covers the case where the JS event loop exits with a
   *  child still running (e.g. an in-flight graceful shutdown timer). */
  private terminating: Promise<void> | null = null;
  private pendingPids: Set<number> = new Set();

  /** M3b fix: process.on('exit') safety net (idempotent) — walks any pending
   *  python group pids recorded by kill() and SIGKILLs them synchronously on
   *  process exit. Also installs a SIGINT handler that triggers full cleanup.
   *  No-op when nothing is pending. */
  private static exitGuardInstalled = false;
  private static installExitGuard(): void {
    if (ReplSession.exitGuardInstalled) return;
    ReplSession.exitGuardInstalled = true;
    process.on("exit", () => {
      const session = ReplSession as unknown as { pendingPids?: Set<number>; killGroup: (pid: number, sig: NodeJS.Signals) => void };
      if (!session.pendingPids || session.pendingPids.size === 0) return;
      for (const pid of session.pendingPids) {
        try { session.killGroup(pid, "SIGKILL"); } catch { /* gone */ }
        // M3b fix: nuke the whole process group via pkill so kernel children
        // spawned by uv/python (separate group under detached child) also die.
        try { require("node:child_process").execSync("pkill -KILL -g " + pid + " 2>/dev/null || true"); } catch { /* gone */ }
      }
      session.pendingPids.clear();
    });
    process.on("SIGINT", () => {
      const session = ReplSession as unknown as { pendingPids?: Set<number>; killGroup: (pid: number, sig: NodeJS.Signals) => void };
      if (!session.pendingPids || session.pendingPids.size === 0) return;
      for (const pid of session.pendingPids) session.killGroup(pid, "SIGKILL");
    });
  }
  /** Best-effort cleanup of the live mirror directory (shared by kill/terminate). */
  private releaseMirrorStore(): void {
    // RF-W2.4: best-effort cleanup of the live mirror directory. Fire-and-forget;
    // a failure here must not delay the shutdown sequence.
    if (this.mirrorStore) {
      const ms = this.mirrorStore;
      this.mirrorStore = null;
      void ms.cleanup().catch((e) => {
        console.warn("polyrepl: failed to cleanup CLM mirror store", e);
      });
    }
  }
  kill(): void {
    this.releaseMirrorStore();
    this.killedByUser = true;
    if (this.child) {
      const pid = this.child.pid ?? 0;
      if (pid) this.pendingPids.add(pid);
      if (this.backend.language === "python") {
        try {
          this.child.stdin?.write(buildCmdShutdown() + "\n");
        } catch {
          /* stdin already closed */
        }
      }
      const child = this.child;
      this.child = null;
      this.terminating = (async (): Promise<void> => {
        await Promise.race([
          new Promise<void>((resolve) => child.once("exit", () => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 3000)),
        ]);
        if (pid && child.exitCode === null) this.killGroup(pid, "SIGKILL");
        this.pendingPids.delete(pid);
      })();
    }
    this.child = null;
  }
  /** D39: terminate the owned process tree and AWAIT its confirmed end.
   *  Graceful shutdown first (the bridge tears its kernel down itself),
   *  then group SIGKILL, then confirmation polling. Returns true when the
   *  tree is confirmed gone within the bound. Never throws. */
  async terminate(opts?: TerminateTreeOptions): Promise<boolean> {
    this.releaseMirrorStore();
    this.killedByUser = true;
    const child = this.child;
    this.child = null;
    if (!child) return true;
    const pid = child.pid ?? 0;
    if (pid) this.pendingPids.add(pid);
    const outcome = terminateProcessTree(child, {
      graceful: this.backend.language === "python"
        ? () => {
            try {
              child.stdin?.write(buildCmdShutdown() + "\n");
            } catch {
              /* already closed */
            }
          }
        : undefined,
      ...(opts ?? {}),
    }).finally(() => {
      if (pid) this.pendingPids.delete(pid);
    });
    this.terminating = outcome.then(() => undefined);
    try {
      return await outcome;
    } catch {
      return false;
    }
  }
  /** M3b: raw protocol line into the bridge stdin (test hooks / control ops). */
  pythonCmdLine(line: string): void {
    this.child?.stdin?.write(line + "\n");
  }
  /**
   * RF-13 (M1): runs a script with host sub-call support.
   * Lua yield => REQ sentinel => TS handler => resume with the result.
   * Python (M3e): the kernel-side llm_query blocks internally; the bridge
   * forwards the REQ marker and the resume chunk feeds the answer back.
   * A single deadline covers every stage; abort kills the subprocess.
   */
  async execWithHostCalls(
    script: string,
    handler: (req: { kind: string; prompt: string }) => Promise<string>,
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<TurnResult> {
    await this.ensureAlive();
    const deadline = Date.now() + Math.max(1, opts?.timeoutMs ?? 30000);
    let accumulated = "";
    let arg: string = script;
    let isResume = false;
    // RF-NMCP-005: the JS bridge answers host calls under the TURN nonce (its
    // RF-JSH-17 contract), so every resume stage reuses the first nonce. Lua and
    // Python emit under the resume nonce and keep a fresh one per stage.
    let jsResumeNonce: string | null = null;
    for (;;) {
      const nonce: string =
        isResume && this.backend.language === "js" && jsResumeNonce !== null ? jsResumeNonce : randomNonce();
      if (this.backend.language === "js" && jsResumeNonce === null) jsResumeNonce = nonce;
      const chunk = isResume
        ? this.host.buildHostResumeChunk(arg, nonce)
        : this.host.buildHostCallTurnChunk(arg, nonce);
      const remaining = Math.max(1, deadline - Date.now());
      const res = await this.writeAndCollect(chunk + "\n", remaining, nonce, opts?.signal);
      accumulated += res.output;
      if (!res.ok) return { ok: false, error: res.error, output: accumulated };
      if (res.hostReq) {
        try {
          arg = await handler(res.hostReq);
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            output: accumulated,
          };
        }
        isResume = true;
        continue;
      }
      return { ok: true, output: accumulated, returns: res.returns };
    }
  }
  // ---------- internals ----------
  private killGroup(pid: number, signal: NodeJS.Signals): void {
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        /* already gone */
      }
    }
  }
  private async ensureAlive(): Promise<void> {
    // M3b fix (RF-82): front-load the python kernel warm-up on the first turn so that
    // persistSnapshot / execute do not race a cold-cache kernel boot.
    if (this.child && this.backend.language === "python" && this.pyBoot && !this.prewarmed) {
      this.prewarmed = true;
      try { await this.executeRaw("import sys as _sys; _sys.stdout.write('\\n'); _sys.stdout.flush()", 60_000); } catch { /* ignore */ }
      return;
    }

    if (this.child) return;
    if (this.killedByUser) throw new Error("session closed explicitly");
    // M3b fix: await any in-flight terminate before spawning a new child so
    // ensureAlive() never produces an orphan by racing the previous kill.
    if (this.terminating) { try { await this.terminating; } catch { /* ignore */ } }
    // M3b fix (RF-86): after a kernel restart, warm the new kernel before the next user turn.
    if (this.child && this.backend.language === "python" && this.pyBoot && !this.prewarmed) {
      this.prewarmed = true;
      try { await this.executeRaw("import sys as _sys; _sys.stdout.write('\\n'); _sys.stdout.flush()", 30_000); } catch { /* ignore */ }
    }
    if (!this.child && this.backend.language === "python" && this.pythonKernelRestarted && this.pyBoot) {
      // M3b fix (RF-86): after a kernel restart, warm the brand-new kernel before next turn.
      try { await this.executeRaw("import sys as _sys; _sys.stdout.write('\\n'); _sys.stdout.flush()", 60_000); } catch { /* ignore */ }
      this.pythonKernelRestarted = false;
    }

    // RF-NAMING-02: reuse the resolved interpreter on respawn (no second discovery).
    await this.start({ luaBin: this.interpreterBin || undefined });
    this.agentVersion++;
  }
  // RF-FIX-LIB-03: 4th arg `opts` is forwarded to writeAndCollect so
  // bootstrap callers can opt into gracefulOnTimeout (no SIGKILL on
  // bootstrap-timeout). Default behaviour (no opts) is unchanged.
  private executeRaw(
    code: string,
    timeoutMs: number,
    signal?: AbortSignal,
    opts?: { gracefulOnTimeout?: boolean },
  ): Promise<TurnResult> {
    const nonce = randomNonce();
    const chunk = this.backend.buildTurnChunk(code, nonce);
    return this.writeAndCollect(chunk + "\n", timeoutMs, nonce, signal, opts);
  }
  /**
   * RF-L55-01: Lua 5.5's interactive reader splits a physical line at 512 bytes, so the
   * one-line-per-chunk protocol silently truncates any chunk above that (preamble 1677 B,
   * dumps with many keys, user scripts). Write the chunk to a private file and send the
   * SHORT `dofile("...")` line instead — identical semantics, no line-length assumption,
   * and it works unchanged on 5.1-5.5.
   */
  private spoolChunk(line: string): { line: string; file?: string } {
    if (this.backend.language !== "lua") return { line };
    const body = line.replace(/\n$/, "");
    if (Buffer.byteLength(body) <= 400) return { line };
    try {
      const dir = path.join(this.projectRoot, ".agent", "turns");
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `chunk-${process.pid}-${randomNonce()}.lua`);
      fs.writeFileSync(file, body + "\n", { mode: 0o600 });
      const quoted = file.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      return { line: `dofile("${quoted}")\n`, file };
    } catch {
      return { line }; // never break a turn on spool I/O
    }
  }

  private async writeAndCollect(
    rawLine: string,
    timeoutMs: number,
    nonce: string,
    signal?: AbortSignal,
    // RF-FIX-LIB-03: Two-Phase Termination — gracefulOnTimeout=true suppresses
    // simulateCrash() when the timer fires, preserving session.child for
    // bootstrap calls (preamble, globalsChunk, helpersLoadChunk, restore).
    // The default (false) preserves the legacy RNF-02 SIGKILL behavior for
    // raw user code in session.execute().
    opts?: { gracefulOnTimeout?: boolean },
  ): Promise<TurnResult> {
    const spooled = this.spoolChunk(rawLine);
    try {
      return await this.collect(spooled.line, timeoutMs, nonce, signal, opts);
    } finally {
      if (spooled.file) { try { fs.rmSync(spooled.file, { force: true }); } catch { /* best effort */ } }
    }
  }

  private async collect(
    line: string,
    timeoutMs: number,
    nonce: string,
    signal?: AbortSignal,
    opts?: { gracefulOnTimeout?: boolean },
  ): Promise<TurnResult> {
    // RF-DISPOSE: auto-respawn if the previous subprocess is dead. The test
    // (RF-DISPOSE-05) calls execute() twice and expects different PIDs, which
    // means the second call must respawn a fresh child if the first is gone.
    if (!this.child || !this.child.stdin || !this.child.stdout) {
      if (this.killedByUser) {
        return { ok: false, error: "session closed explicitly", output: "" };
      }
      try { await this.ensureAlive(); } catch { /* ignore */ }
    }
    const child = this.child!;
    if (!child || !child.stdin || !child.stdout) {
      return Promise.resolve({ ok: false, error: "subprocess dead", output: "" });
    }
    const isPy = this.backend.language === "python";
    const isJs = this.backend.language === "js";
    if (isPy) this.pyBridgeLines = [];
    const stdin = child.stdin;
    const stdout = child.stdout;
    // RF-REPLCORE-08 / D22: a dead child's stdin reports EPIPE / ERR_STREAM_DESTROYED
    // asynchronously. With no listener that becomes an uncaughtException and takes the
    // worker down. Attach ONCE per child stream (never removed, so a late error during
    // cleanup stays guarded); the turn's own `exit`/write-callback path reports the
    // failure, so the stream-level error itself is swallowed.
    if (stdin.listenerCount("error") === 0) {
      stdin.on("error", () => { /* surfaced by the turn's failure path */ });
    }
    // RF-ECHO: one cleanup closure so every resolve path strips the same way,
    // including the exact echoed input line (readline-backed REPLs echo it).
    const strip = (raw: string): string =>
      stripReplNoise(raw, { firstRead: !this.firstReadDone, sentLine: line });
    return new Promise<TurnResult>((resolve) => {
      let settled = false;
      let retsBuffered = false;
      const pendingReturns: string[] = [];
      const collectBuffer: string[] = [];
      const collectedText = () => collectBuffer.join("");
      const renderedPyOutput = () => {
        const events = this.pyBridgeLines
          .filter((l): l is Extract<BridgeLine, { kind: "msg" }> => l.kind === "msg")
          .map((l) => classifyMessage(l.message));
        return renderTurn(events);
      };
      const policy: "graceful" | "hard" = opts?.gracefulOnTimeout ? "graceful" : "hard";
      const timer = setTimeout(() => {
        cleanup();
        settled = true;
        if (policy === "hard") {
          // RNF-02: infinite loop => SIGKILL; next call re-spawns (RNF-04).
          // Bootstrap calls (preamble/helpersLoadChunk/...) opt into
          // gracefulOnTimeout=true to skip this escalation and keep the
          // bridge alive for a retry.
          this.simulateCrash();
        }
        resolve({
          ok: false,
          error: `execution timed out after ${timeoutMs}ms`,
          output: strip(collectedText()),
          details: { policy },
        });
      }, timeoutMs);
      const onExit = (): void => {
        if (!settled) {
          cleanup();
          settled = true;
          this.child = null;
          resolve({
            ok: false,
            error: "repl process exited before sentinel",
            output: strip(collectedText()),
          });
        }
      };
      // RF-09 fix (TDZ): `onData` is assigned further below; an already-aborted
      // signal reaches cleanup() BEFORE that assignment, so the reference must
      // exist (and be optional) instead of hitting a temporal dead zone.
      let onData: ((buf: Buffer) => void) | null = null;
      const cleanup = (): void => {
        clearTimeout(timer);
        if (onData) stdout.off("data", onData);
        child.off("exit", onExit);
        signal?.removeEventListener("abort", onAbort);
      };
      // RF-09: abort during the turn kills the subprocess immediately (RNF-05 <1s)
      const onAbort = (): void => {
        if (settled) return;
        cleanup();
        settled = true;
        this.simulateCrash();
        resolve({
          ok: false,
          error: "turn cancelled by abort signal",
          output: strip(collectedText()),
        });
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      onData = (buf: Buffer): void => {
        if (settled) return;
        this.leftover += buf.toString("utf8");
        for (;;) {
          const nl = this.leftover.indexOf("\n");
          if (nl < 0) break;
          const lineOut = this.leftover.slice(0, nl);
          this.leftover = this.leftover.slice(nl + 1);
          // Interactive mode echoes input (pasted prompt: "> <line>");
          // normalises prompt prefixes ONLY for the echo comparison (Lua only —
          // the bridge never echoes, M3b).
          if (!isPy && !this.echoSkipped) {
            const bare = lineOut.replace(/^(?:> )+/, "");
            if (bare === this.pendingEchoLine) {
              this.echoSkipped = true;
              continue;
            }
          }
          // RF-795: JS bridge emits JSREPL-prefixed sentinels; Lua keeps LUAREPL.
          // A readline-less Lua build does NOT echo the submitted line, so the
          // `> ` prompt can share the physical line with the sentinel
          // (`> <<LUAREPL:<nonce>:OK>>`). Strip the prompt prefixes before
          // matching, or every turn hangs waiting for a frame that already
          // arrived (Lua 5.5 compiled without readline).
          const probeLine = lineOut.trim().replace(/^(?:> )+/, "");
          const sentinel = parseSentinelLine(probeLine, isPy ? "PYREPL" : isJs ? "JSREPL" : "LUAREPL");
          if (sentinel && sentinel.nonce === nonce) {
            const output = strip(collectedText());
            this.firstReadDone = true;
            cleanup();
            settled = true;
            if (sentinel.kind === "req") {
              const parts = sentinel.payload.split("\x01");
              // RF-NMCP-005: a host call interrupts the turn. For Python the user
              // output produced before the call lives in MSG frames; render and
              // clear them here (the OK path does the same) so no output is lost.
              let reqOutput = output;
              if (isPy) {
                const rendered = renderedPyOutput();
                this.pyBridgeLines = [];
                reqOutput = rendered.output + output;
              }
              resolve({
                ok: true,
                output: reqOutput,
                returns: [],
                hostReq: { kind: parts[0] ?? "", prompt: parts.slice(1).join("\x01") },
              });
              return;
            }
            if (sentinel.kind === "ok") {
              if (isPy) {
                const rendered = renderedPyOutput();
                this.pyBridgeLines = [];
                if (!rendered.ok) {
                  const errOut = (rendered.output.length > 0 && !rendered.output.endsWith("\n") ? "\n" : "") + (rendered.error ?? "turn failed");
                  resolve({ ok: false, error: rendered.error ?? "turn failed", output: rendered.output + errOut });
                } else {
                  resolve({ ok: true, output: rendered.output, returns: retsBuffered ? pendingReturns : [] });
                }
              } else if (isJs) {
                // RF-795: the JS bridge returns the rendered user output in the
                // OK sentinel payload (console output + last-expression value).
                // Prepend any stray stdout lines that were buffered (e.g. RET
                // lines are consumed separately; anything else is noise).
                const payloadOut = sentinel.payload ?? "";
                // RNF-26: reuse the SAME sanitized buffer as Lua/Python. Reading
                // collectedText() raw prepended a stale protocol frame left by an
                // already-resolved turn (reported as "<<JSREPL:<nonce>:OK:>>").
                const finalOut = output.length > 0 ? output + payloadOut : payloadOut;
                resolve({ ok: true, output: finalOut, returns: retsBuffered ? pendingReturns : [] });
              } else {
                resolve({ ok: true, output, returns: retsBuffered ? pendingReturns : [] });
              }
            } else {
              if (isPy) {
                const rendered = renderedPyOutput();
                this.pyBridgeLines = [];
                resolve({ ok: false, error: sentinel.error, output: rendered.output });
              } else {
                resolve({ ok: false, error: sentinel.error, output });
              }
            }
            return;
          }
          const retPrefix = isJs ? "<<JSREPL_RET>>" : isPy ? "<<PYREPL_RET>>" : "<<LUAREPL_RET>>";
          if (probeLine.startsWith(retPrefix)) {
            const hex = probeLine.slice(retPrefix.length).trim();
            pendingReturns.push(Buffer.from(hex, "hex").toString("utf8"));
            retsBuffered = true;
            continue;
          }
          if (isPy) {
            const bl = parseBridgeLine(lineOut.trim());
            if (bl.kind !== "other") {
              if (bl.kind === "boot") {
                this.pyBoot = bl.info;
                continue;
              }
              if (bl.kind === "notice") {
                this.pyNotices.push(bl.text);
                if (bl.text.includes("restarted")) this.pythonKernelRestarted = true;
                continue;
              }
              if (bl.kind === "pong") continue;
              if ((bl.kind === "msg" || bl.kind === "ret") && bl.nonce !== nonce) continue; // stray response frames
              if (bl.kind === "msg" || bl.kind === "ret") {
                if (bl.kind === "msg") this.pyBridgeLines.push(bl);
                else {
                  pendingReturns.push(bl.text);
                  retsBuffered = true;
                }
                continue;
              }
            }
          }
          collectBuffer.push(lineOut + "\n");
        }
      };
      stdout.on("data", onData);
      child.once("exit", onExit);
      this.echoSkipped = false;
      this.pendingEchoLine = line.trimEnd();
      try {
        stdin.write(line, (err) => {
          // RF-REPLCORE-08 / D22: a write into a dead child fails asynchronously (EPIPE).
          // Route it into the turn's normal failure path instead of an unhandled error.
          if (err && !settled) onExit();
        });
      } catch {
        // Synchronous variant (ERR_STREAM_DESTROYED): same normal failure path.
        if (!settled) onExit();
      }
    });
  }
}
/** Stable per-project kernel dir salt (RF-83: per-project-root kernel lifecycle). */
function hashRoot(root: string): string {
  return createHash("sha1").update(root).digest("hex").slice(0, 12);
}

/** RNF-25: sanitized env for the python bridge/kernel — no ambient python path. */
function pythonEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  delete env.PYTHONSTARTUP;
  env.PYTHONNOUSERSITE = "1";
  return env;
}
/** RF-66h/RF-344: motivation preamble for [HELPERS] catalog — i18n-aware.
 *  Python branch: localized intro, mapping, AND import-contract guidance
 *  (helpers pre-loaded; `import helpers` safe; packs as direct globals).
 *  Lua branch: byte-identical to the pre-i18n text (regression guard). */
export function getHelpersPreamble(language: "lua" | "python" | "js" | "julia" | "lisp" | "shell" = "lua", locale?: "en-us" | "pt-br"): string {
  const intro = t(
    language === "python"
      ? "helpers.preamble.python.intro"
      : language === "js"
        ? "helpers.preamble.js.intro"
        : language === "shell"
          ? "helpers.preamble.shell.intro"
          : "helpers.preamble.lua.intro",
    undefined,
    locale,
  );
  const mapping = t(
    language === "python"
      ? "helpers.preamble.python.mapping"
      : language === "js"
        ? "helpers.preamble.js.mapping"
        : language === "shell"
          ? "helpers.preamble.shell.mapping"
          : "helpers.preamble.lua.mapping",
    undefined,
    locale,
  );
  const principles = t("helpers.preamble.principles", undefined, locale);
  const lines = [intro, principles, mapping];
  if (language === "python") {
    // RF-344: only the Python branch teaches the import contract — the Lua
    // helpers use a different mechanism and `import helpers` is N/A there.
    lines.push(t("helpers.preamble.python.importNote", undefined, locale));
  } else if (language === "js") {
    // RF-783: JSREPL uses globalThis.* and the embedded helpers pack (no
    // "import" syntax for the .mjs bridge).
    lines.push(t("helpers.preamble.js.note", undefined, locale));
  }
  return lines.join("\n");
}



// ============================================================================
// Managed session rollover (D38/D39): fresh session per turn (RF-03) with a
// pre-warmed replacement and CONFIRMED process-tree termination.
//
// The previous per-turn teardown was fire-and-forget (kill() assigns
// this.terminating and returns); nothing awaited the bridge/kernel exit, so
// every turn leaked an orphaned bridge.py + ipykernel pair. The rollover
// below replaces it: evict the used session, await the confirmed end of its
// process tree (bridge + kernel descendants), and provision exactly one
// tracked pre-warm for the next turn. The completed turn's interpreter is
// NEVER reused.
// ============================================================================

/** D39: idle bound for an unconsumed pre-warmed session (no leak when turns stop). */
export const ROLLOVER_IDLE_MS = 120_000;
/** Graceful-exit window before SIGKILL. Matches the historical kill() 3 s. */
const ROLLOVER_GRACE_MS = 3_000;
/** Bound for confirmed tree termination. Rollover/shutdown never hang past this per session. */
const ROLLOVER_CONFIRM_MS = 10_000;
/** Confirmation poll interval. */
const ROLLOVER_CONFIRM_POLL_MS = 50;
/** Bound for awaiting in-flight pre-warm boots during shutdown (late arrivals self-terminate). */
export const ROLLOVER_SHUTDOWN_SETTLE_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitFor(cond: () => boolean, budgetMs: number, pollMs: number): Promise<boolean> {
  const start = Date.now();
  for (;;) {
    if (cond()) return true;
    if (Date.now() - start >= budgetMs) return cond();
    await sleep(Math.min(pollMs, Math.max(0, budgetMs - (Date.now() - start))));
  }
}

/** True when no live process has this pid (EPERM = alive but unpermitted). */
function childGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== "EPERM";
  }
}

/**
 * True when the process group holds no members; null when pgrep is
 * unavailable (caller falls back to the leader check). pgrep exits 1 on
 * "no processes matched" — that IS the drained signal.
 */
function groupDrained(pgid: number): boolean | null {
  try {
    const out = execFileSync("pgrep", ["-g", String(pgid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.trim() === "";
  } catch (err) {
    return (err as { status?: unknown })?.status === 1 ? true : null;
  }
}

/** Group SIGKILL + pkill belt (mirrors the exit-guard shape). Best-effort. */
function killTree(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
  try {
    execFileSync("pkill", ["-KILL", "-g", String(pid)], { stdio: "ignore" });
  } catch {
    /* best effort (pgrep/pkill absent, already gone) */
  }
}

export interface TerminateTreeOptions {
  /** Graceful shutdown hook (e.g. bridge shutdown command). Best-effort. */
  graceful?: () => void;
  /** Wait for natural exit before SIGKILL. Default ROLLOVER_GRACE_MS. */
  graceMs?: number;
  /** Bound for confirmed termination. Default ROLLOVER_CONFIRM_MS. */
  confirmMs?: number;
  /** Confirmation poll interval. Default ROLLOVER_CONFIRM_POLL_MS. */
  pollMs?: number;
}

/**
 * Terminate one process tree and AWAIT its confirmed end: graceful hook,
 * bounded natural-exit wait, group SIGKILL, then leader + group-drain
 * polling. Returns true when the tree is confirmed gone within the bound.
 * Never throws; never hangs past grace + confirm.
 */
export async function terminateProcessTree(
  child: ChildProcess | null | undefined,
  opts: TerminateTreeOptions = {},
): Promise<boolean> {
  try {
    if (!child) return true;
    const pid = child.pid;
    if (pid === undefined) return true;
    if (child.exitCode !== null) return true;
    try {
      opts.graceful?.();
    } catch {
      /* best effort */
    }
    const pollMs = opts.pollMs ?? ROLLOVER_CONFIRM_POLL_MS;
    await waitFor(() => child.exitCode !== null, opts.graceMs ?? ROLLOVER_GRACE_MS, pollMs);
    if (child.exitCode === null) killTree(pid);
    return await waitFor(
      () => childGone(pid) && groupDrained(pid) !== false,
      opts.confirmMs ?? ROLLOVER_CONFIRM_MS,
      pollMs,
    );
  } catch {
    return false;
  }
}

/** Structural session surface the rollover pool manages (ReplSession satisfies it). */
export interface PooledSession {
  start(): Promise<void>;
  terminate(): Promise<boolean>;
}

/** Observable rollover lifecycle (audit + tests). Never thrown to callers. */
export type RolloverEvent =
  | { type: "consumed"; projectRoot: string; hit: "ready" | "prewarm" | "boot" }
  | { type: "ready"; projectRoot: string }
  | { type: "prewarm-failed"; projectRoot: string; error: string }
  | { type: "retire-start"; projectRoot: string }
  | { type: "retired"; projectRoot: string; confirmed: boolean }
  | { type: "expired"; projectRoot: string }
  | { type: "shutdown" };

export interface TurnSessionPoolOptions {
  /** Backend-specific construction (lua: plain ReplSession; python: + PythonBackend). */
  createSession: (projectRoot: string) => PooledSession;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
  /** Idle bound for an unconsumed pre-warm. Default ROLLOVER_IDLE_MS. */
  idleMs?: number;
  /** Observer for the rollover lifecycle (audit/tests). Must never throw. */
  onEvent?: (event: RolloverEvent) => void;
}

interface PrewarmEntry {
  epoch: number;
  claimed: boolean;
  outcome: Promise<{ session: PooledSession } | { error: unknown }>;
}

/**
 * Managed rollover pool (D38/D39): exactly one hand-out per turn, exactly one
 * tracked pre-warm between turns, confirmed termination before eviction.
 *
 * Identity rules (stale-cleanup protection by construction):
 * - eviction from the hand-out map compares identity (never evicts a newer session);
 * - termination operates on the captured session object and never re-reads the maps;
 * - a pre-warm installs only for its own epoch (reset/shutdown bump it; late
 *   arrivals self-terminate instead of leaking).
 */
export class TurnSessionPool {
  private ready = new Map<string, { session: PooledSession; idleTimer: unknown }>();
  private prewarm = new Map<string, PrewarmEntry>();
  private retiring = new Set<PooledSession>();
  /** Handed-out sessions: tracked (never evicted/killed by others) until rollover. */
  private checkedOut = new Set<PooledSession>();
  private epoch = 0;
  private closed = false;
  private readonly setTimeout: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeout: (handle: unknown) => void;
  private readonly idleMs: number;

  constructor(private readonly opts: TurnSessionPoolOptions) {
    this.setTimeout = opts.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    this.clearTimeout = opts.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.idleMs = opts.idleMs ?? ROLLOVER_IDLE_MS;
  }

  /** Test/audit seam: is this exact session object still tracked (ready, retiring, or handed out)? */
  isTracked(projectRoot: string, session: PooledSession): boolean {
    return this.ready.get(projectRoot)?.session === session
      || this.retiring.has(session)
      || this.checkedOut.has(session);
  }

  private emit(event: RolloverEvent): void {
    try {
      this.opts.onEvent?.(event);
    } catch {
      /* observers must never break the pool */
    }
  }

  private clearTimer(handle: unknown): void {
    try {
      if (handle !== undefined) this.clearTimeout(handle);
    } catch {
      /* best effort */
    }
  }

  /**
   * Hand out a session for a turn: ready entry first (no boot wait), else an
   * in-flight pre-warm (single-flight: only the first waiter consumes it),
   * else a direct boot. A failed boot throws exactly as today and installs
   * nothing. Never hands out the same session twice.
   */
  async getSession(projectRoot: string): Promise<PooledSession> {
    if (this.closed) throw new Error(`session pool closed for ${projectRoot}`);
    const hit = this.ready.get(projectRoot);
    if (hit) {
      this.ready.delete(projectRoot);
      this.clearTimer(hit.idleTimer);
      this.checkedOut.add(hit.session);
      this.emit({ type: "consumed", projectRoot, hit: "ready" });
      return hit.session;
    }
    const inflight = this.prewarm.get(projectRoot);
    if (inflight) {
      inflight.claimed = true;
      this.prewarm.delete(projectRoot);
      const outcome = await inflight.outcome;
      if ("error" in outcome) throw outcome.error;
      if (this.closed) {
        void outcome.session.terminate().catch(() => false);
        throw new Error(`session pool closed for ${projectRoot}`);
      }
      this.checkedOut.add(outcome.session);
      this.emit({ type: "consumed", projectRoot, hit: "prewarm" });
      return outcome.session;
    }
    const session = this.opts.createSession(projectRoot);
    await session.start();
    this.checkedOut.add(session);
    this.emit({ type: "consumed", projectRoot, hit: "boot" });
    return session;
  }

  /**
   * End-of-turn rollover (D38): the snapshot is already written by the caller
   * (order kept). Takes the used session out of the hand-out path, awaits the
   * CONFIRMED termination of its process tree, then provisions exactly one
   * tracked replacement pre-warm. Never reuses the completed turn's session.
   */
  async rollover(projectRoot: string, used: PooledSession): Promise<void> {
    // (a) out of the hand-out path — identity-checked, never evicts a newer session.
    // The used session also leaves circulation (checked-out set) for the retiring set.
    const current = this.ready.get(projectRoot);
    if (current?.session === used) {
      this.ready.delete(projectRoot);
      this.clearTimer(current.idleTimer);
    }
    this.checkedOut.delete(used);
    if (this.closed) {
      try {
        await used.terminate();
      } catch {
        /* best effort */
      }
      return;
    }
    // (b) track the retiring session, terminate + confirm (captured object only).
    this.retiring.add(used);
    this.emit({ type: "retire-start", projectRoot });
    // (c) provision the replacement up front so its boot overlaps termination.
    this.ensurePrewarm(projectRoot);
    let confirmed = false;
    try {
      confirmed = await used.terminate();
    } catch {
      confirmed = false;
    }
    this.retiring.delete(used);
    this.emit({ type: "retired", projectRoot, confirmed });
  }

  /** Start one tracked pre-warm boot unless one is already in flight. Never throws. */
  private ensurePrewarm(projectRoot: string): void {
    if (this.closed || this.prewarm.has(projectRoot)) return;
    const epoch = this.epoch;
    const entry: PrewarmEntry = {
      epoch,
      claimed: false,
      outcome: (async (): Promise<{ session: PooledSession } | { error: unknown }> => {
        try {
          const session = this.opts.createSession(projectRoot);
          await session.start();
          return { session };
        } catch (error) {
          return { error };
        }
      })(),
    };
    this.prewarm.set(projectRoot, entry);
    void entry.outcome.then((result) => {
      try {
        if (entry.claimed) return;
        if (this.prewarm.get(projectRoot) !== entry) {
          this.dropArrival(result);
          return;
        }
        this.prewarm.delete(projectRoot);
        if ("error" in result) {
          this.emit({
            type: "prewarm-failed",
            projectRoot,
            error: result.error instanceof Error ? result.error.message : String(result.error),
          });
          return;
        }
        if (this.closed || entry.epoch !== this.epoch) {
          this.dropArrival(result);
          return;
        }
        const idleTimer = this.setTimeout(
          () => this.expireIdle(projectRoot, result.session),
          this.idleMs,
        );
        this.ready.set(projectRoot, { session: result.session, idleTimer });
        this.emit({ type: "ready", projectRoot });
      } catch {
        /* never break */
      }
    });
  }

  /** Drop a superseded boot arrival (terminate immediately so it can never leak). */
  private dropArrival(result: { session: PooledSession } | { error: unknown }): void {
    if (!("error" in result)) {
      void result.session.terminate().catch(() => false);
    }
  }

  /** Idle expiry (D39): an unconsumed pre-warm is terminated after the idle bound. */
  private expireIdle(projectRoot: string, session: PooledSession): void {
    if (this.ready.get(projectRoot)?.session !== session) return;
    this.ready.delete(projectRoot);
    this.emit({ type: "expired", projectRoot });
    void session.terminate().catch(() => false);
  }

  /**
   * Best-effort reset (legacy test seam): tracking is cleared synchronously
   * (isolation is immediate even for non-awaiting callers), then the bounded
   * terminations are awaited. In-flight boots self-terminate on arrival
   * (epoch bump). The pool stays open.
   */
  async reset(): Promise<void> {
    this.epoch += 1;
    const tracked: PooledSession[] = [];
    for (const [, entry] of this.ready) {
      this.clearTimer(entry.idleTimer);
      tracked.push(entry.session);
    }
    this.ready.clear();
    this.prewarm.clear();
    this.checkedOut.clear();
    await Promise.all(tracked.map((s) => s.terminate().catch(() => false)));
  }

  /**
   * Awaitable shutdown: terminates + awaits the ready sessions and the pending
   * pre-warms (in-flight boots are awaited within the settle bound; late
   * arrivals self-terminate via the closed flag). Bounded by the per-session
   * confirmation bound plus the settle bound — never hangs.
   */
  async shutdown(): Promise<void> {
    this.closed = true;
    this.epoch += 1;
    const tracked: PooledSession[] = [];
    for (const [, entry] of this.ready) {
      this.clearTimer(entry.idleTimer);
      tracked.push(entry.session);
    }
    this.ready.clear();
    const inflight = [...this.prewarm.values()];
    this.prewarm.clear();
    this.checkedOut.clear();
    const outcomes = await Promise.all(
      inflight.map(async (entry) => {
        let timer: unknown;
        try {
          return (await Promise.race([
            entry.outcome,
            new Promise<null>((resolve) => {
              timer = this.setTimeout(() => resolve(null), ROLLOVER_SHUTDOWN_SETTLE_MS);
            }),
          ])) as { session: PooledSession } | { error: unknown } | null;
        } finally {
          if (timer !== undefined) this.clearTimer(timer);
        }
      }),
    );
    for (const outcome of outcomes) {
      if (outcome !== null && !("error" in outcome)) tracked.push(outcome.session);
    }
    await Promise.all(tracked.map((s) => s.terminate().catch(() => false)));
    this.emit({ type: "shutdown" });
  }
}
