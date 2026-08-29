// Persistent REPL session: spawn of the pure Lua interpreter in -i mode,
// per-turn sentinel protocol, Memento snapshot/restore (RF-03),
// SIGKILL timeout (RNF-02), and automatic re-spawn with restore (RNF-04).
// M3b: the same session drives the PYREPL bridge (Python/Jupyter) through the
// InterpreterBackend seam — line protocol, message classification and
// process-group kill semantics are backend-aware while Lua stays byte-identical.
// USER DECISION (2026-08-26): no rep.lua/luarepl — active interpreter is direct.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { LuaBackend } from "./backend-lua.js";
import type { BackendDiscovery, InterpreterBackend } from "./backend.js";
import { parseSentinelLine, randomNonce, stripReplNoise } from "./protocol.js";
import {
  buildCmdShutdown,
  parseBridgeLine,
  type BootInfo,
  type BridgeLine,
} from "./jupyter-wire.js";
import { classifyMessage, renderTurn } from "./jupyter-parser.js";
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
  | { ok: false; error: string; output: string };
export class LuaReplSession {
  private child: ChildProcess | null = null;
  private leftover = "";
  private firstReadDone = false;
  private killedByUser = false;
  private luaBin = "";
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
  /** M3b: set after the first python turn completes — guards the kernel-warm prewarm (RF-82). */
  private prewarmed = false;
  public luaVersion = "";
  /** M3b: python boot info surfaced by the bridge (RF-80/[ENV]). */
  public pyBoot: BootInfo | null = null;
  /** Binário do interpretador resolvido (rótulo [ENV] verídico). */
  public interpreterBin = "";
  public agentVersion = 1;
  constructor(
    public readonly projectRoot: string,
    /** RF-78: backend seam — the default keeps the legacy Lua behavior. */
    public readonly backend: InterpreterBackend = new LuaBackend(),
  ) {}
  /** Canonical factory (AGENTS.md §5 RF-03 pattern): session ready, snapshot restored. */
  static async start(opts: Partial<SessionOptions> & { projectRoot: string }): Promise<LuaReplSession> {
    const session = new LuaReplSession(opts.projectRoot);
    await session.start(opts);
    return session;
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
    const interp = this.discovery ?? (await this.backend.discover({ overrideBin: opts.luaBin, projectRoot: this.projectRoot }));
    if (!this.discovery) this.discovery = interp;
    this.luaBin = interp.bin;
    const isPy = this.backend.language === "python";
    this.interpreterBin = interp.bin;
    // Asset dirs: dist/* in production (built from src/*), src/* under tests.
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const luaDir = path.resolve(moduleDir, "..", "lua");
    const pyDir = path.resolve(moduleDir, "..", "python");
    const helpersDir = path.join(isPy ? pyDir : luaDir, "helpers") + "/";
    if (isPy) this.pythonSrcDir = pyDir;
    // M3b fix: install process.on('exit') safety net once — SIGKILL any tracked
    // python group pid so an orphaned bridge/kernel cannot outlive the REPL
    // process (e.g. on uncaught exception / SIGINT mid-turn).
    LuaReplSession.installPythonExitGuard();
    const spawnOpts: Parameters<typeof spawn>[2] = isPy
      ? {
          stdio: ["pipe", "pipe", "ignore"] as const, // M3b: bridge stderr noise (jupyter warnings) must NOT block the bridge itself — discard rather than an undrained pipe
          detached: true,
          cwd: this.projectRoot,
          env: pythonEnv(),
        }
      : { stdio: ["pipe", "pipe", "pipe"] as const };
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
      : spawn(interp.bin, this.backend.spawnArgs(interp), spawnOpts);
    this.child = child;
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
      this.backend.preamble({ projectRoot: this.projectRoot, pythonSrcDir: pyDir, helpersDir }),
      180_000, // M3b: cold uv env + ipykernel first import can take 30-60s
    );
    if (!initRes.ok) throw new Error(`failed to initialise REPL: ${initRes.error}`);
    if (isPy) {
      // Helpers library for python: framework pack imported from disk (M3c lands the packs).
      const globalsChunk = this.backend.buildGlobalsChunk({
        projectRoot: this.projectRoot,
        execPath: process.execPath,
        bridgePath: path.join(luaDir, "mcp-bridge.mjs"),
        helpersDir,
        pythonSrcDir: pyDir,
      });
      const gres = await this.executeRaw(globalsChunk, 5000);
      if (!gres.ok) throw new Error(`failed to initialise helpers globals: ${gres.error}`);
      const helpersChunk = this.backend.helpersLoadChunk(pyDir);
      const hres = await this.executeRaw(helpersChunk, 10_000);
      if (!hres.ok) throw new Error(`failed to load helpers library: ${hres.error}`);
      const verRes = await this.executeRaw("import sys; print(sys.version.split()[0])", 5000);
      if (verRes.ok && verRes.returns[0]) this.luaVersion = verRes.returns[0];
    } else {
      // Helpers library (RF-33..RF-43): pure-Lua source injected at every spawn.
      // Lives beside dist/repl/session.js -> dist/lua/helpers.lua (and src/lua in tests).
      const helpersSrc = fs.readFileSync(path.join(luaDir, "helpers.lua"), "utf8");
      const bridgePath = path.join(luaDir, "mcp-bridge.mjs");
      const globalsChunk = this.backend.buildGlobalsChunk({
        projectRoot: this.projectRoot,
        execPath: process.execPath,
        bridgePath,
        helpersDir,
      });
      const gres = await this.executeRaw(globalsChunk, 5000);
      if (!gres.ok) throw new Error(`failed to initialise helpers globals: ${gres.error}`);
      const helpersChunk = this.backend.helpersLoadChunk(helpersSrc);
      const hres = await this.executeRaw(helpersChunk, 10_000);
      if (!hres.ok) throw new Error(`failed to load helpers library: ${hres.error}`);
      const verRes = await this.executeRaw("return _VERSION", 5000);
      if (verRes.ok && verRes.returns[0]) this.luaVersion = verRes.returns[0];
    }
    // RF-03 restore: an existing snapshot is loaded silently (absent = ok)
    if (fs.existsSync(this.snapshotPath)) {
      const rn = randomNonce();
      const restoreCode = this.backend.restoreSnippet(this.snapshotPath, rn, { pythonSrcDir: this.pythonSrcDir, jsonPath: this.jsonPath });
      const chunk = this.backend.buildTurnChunk(restoreCode, rn);
      const res = await this.writeAndCollect(chunk + "\n", 10_000, rn);
      if (!res.ok) throw new Error(`snapshot restore failed: ${res.error}`);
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
      if (fs.existsSync(this.snapshotPath)) {
        const rn = randomNonce();
        const restoreCode = this.backend.restoreSnippet(this.snapshotPath, rn, { pythonSrcDir: this.pythonSrcDir, jsonPath: this.jsonPath });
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
  /** RNF-03/RF-03: serialises AGENT_STATE to disk; returns dump metadata. */
  async persistSnapshot(opts: ExecuteOptions): Promise<SnapshotInfo> {
    await this.ensureAlive();
    fs.mkdirSync(path.dirname(this.snapshotPath), { recursive: true });
    const nonce = randomNonce();
    const code = this.backend.dumpSnippet(this.snapshotPath, nonce, { jsonPath: this.jsonPath });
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
    const res = await this.executeRaw(this.backend.catalogSnippet(), timeoutMs);
    if (!res.ok) throw new Error(`helpers catalog query failed: ${res.error}`);
    const raw = res.returns[0] ?? "";
    if (raw.length === 0) throw new Error("helpers catalog query returned no text");
    // RF-94: apply the helpers preamble (SOLID/DRY/YAGNI/... mapping hints)
    // for BOTH languages; previously only Lua got it.
    return getHelpersPreamble(this.backend.language) + "\n\n" + raw;
  }
  /** Kills the process WITHOUT the normal flow — used in resilience tests (RNF-04). */
  simulateCrash(): void {
    if (this.backend.language === "python" && this.child?.pid) {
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
  private pendingGroupPids: Set<number> = new Set();

  /** M3b fix: process.on('exit') safety net (idempotent) — walks any pending
   *  python group pids recorded by kill() and SIGKILLs them synchronously on
   *  process exit. Also installs a SIGINT handler that triggers full cleanup.
   *  No-op when nothing is pending. */
  private static exitGuardInstalled = false;
  private static installPythonExitGuard(): void {
    if (LuaReplSession.exitGuardInstalled) return;
    LuaReplSession.exitGuardInstalled = true;
    process.on("exit", () => {
      const session = LuaReplSession as unknown as { pendingGroupPids?: Set<number>; killGroup: (pid: number, sig: NodeJS.Signals) => void };
      if (!session.pendingGroupPids || session.pendingGroupPids.size === 0) return;
      for (const pid of session.pendingGroupPids) {
        try { session.killGroup(pid, "SIGKILL"); } catch { /* gone */ }
        // M3b fix: nuke the whole process group via pkill so kernel children
        // spawned by uv/python (separate group under detached child) also die.
        try { require("node:child_process").execSync("pkill -KILL -g " + pid + " 2>/dev/null || true"); } catch { /* gone */ }
      }
      session.pendingGroupPids.clear();
    });
    process.on("SIGINT", () => {
      const session = LuaReplSession as unknown as { pendingGroupPids?: Set<number>; killGroup: (pid: number, sig: NodeJS.Signals) => void };
      if (!session.pendingGroupPids || session.pendingGroupPids.size === 0) return;
      for (const pid of session.pendingGroupPids) session.killGroup(pid, "SIGKILL");
    });
  }
  kill(): void {
    this.killedByUser = true;
    if (this.child) {
      if (this.backend.language === "python") {
        const pid = this.child.pid ?? 0;
        if (pid) this.pendingGroupPids.add(pid);
        try {
          this.child.stdin?.write(buildCmdShutdown() + "\n");
        } catch {
          /* stdin already closed */
        }
        const child = this.child;
        this.child = null;
        this.terminating = (async (): Promise<void> => {
          await Promise.race([
            new Promise<void>((resolve) => child.once("exit", () => resolve())),
            new Promise<void>((resolve) => setTimeout(resolve, 3000)),
          ]);
          if (pid && child.exitCode === null) this.killGroup(pid, "SIGKILL");
          this.pendingGroupPids.delete(pid);
        })();
        return;
      }
      this.child.kill();
    }
    this.child = null;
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
    for (;;) {
      const nonce = randomNonce();
      const chunk = isResume
        ? this.backend.buildHostResumeChunk(arg, nonce)
        : this.backend.buildHostCallTurnChunk(arg, nonce);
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

    await this.start({ luaBin: this.luaBin || undefined });
    this.agentVersion++;
  }
  private executeRaw(code: string, timeoutMs: number, signal?: AbortSignal): Promise<TurnResult> {
    const nonce = randomNonce();
    const chunk = this.backend.buildTurnChunk(code, nonce);
    return this.writeAndCollect(chunk + "\n", timeoutMs, nonce, signal);
  }
  private writeAndCollect(
    line: string,
    timeoutMs: number,
    nonce: string,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    const child = this.child;
    if (!child || !child.stdin || !child.stdout) {
      return Promise.resolve({ ok: false, error: "subprocess dead", output: "" });
    }
    const isPy = this.backend.language === "python";
    if (isPy) this.pyBridgeLines = [];
    const stdin = child.stdin;
    const stdout = child.stdout;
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
      const timer = setTimeout(() => {
        cleanup();
        settled = true;
        // RNF-02: infinite loop => SIGKILL; next call re-spawns (RNF-04)
        this.simulateCrash();
        resolve({
          ok: false,
          error: `execution timed out after ${timeoutMs}ms`,
          output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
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
            output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
          });
        }
      };
      const cleanup = (): void => {
        clearTimeout(timer);
        stdout.off("data", onData);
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
          output: stripReplNoise(collectedText(), { firstRead: !this.firstReadDone }),
        });
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      const onData = (buf: Buffer): void => {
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
          const sentinel = parseSentinelLine(lineOut.trim(), isPy ? "PYREPL" : "LUAREPL");
          if (sentinel && sentinel.nonce === nonce) {
            const output = stripReplNoise(collectedText(), { firstRead: !this.firstReadDone });
            this.firstReadDone = true;
            cleanup();
            settled = true;
            if (sentinel.kind === "req") {
              const parts = sentinel.payload.split("\x01");
              resolve({
                ok: true,
                output,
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
          const retPrefix = isPy ? "<<PYREPL_RET>>" : "<<LUAREPL_RET>>";
          if (lineOut.startsWith(retPrefix)) {
            const hex = lineOut.slice(retPrefix.length).trim();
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
      stdin.write(line);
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
/** RF-66h: motivation preamble for [HELPERS] catalog. */
export function getHelpersPreamble(language: "lua" | "python" = "lua"): string {
  const intro =
    language === "python"
      ? "Prefer helpers over raw Python stdlib -- they save tokens, enforce safety guards, and catch errors early."
      : "Prefer helpers over raw Lua stdlib -- they save tokens, enforce safety guards, and catch errors early.";
  const mapping =
    language === "python"
      ? "open() -> fs.read_file | subprocess.run -> sh.run | print() -> fs.write_file | manual json.dumps -> json.encode"
      : "io.open -> fs.read_file | os.execute -> sh.run | io.write -> fs.write_file | manual concat -> json.encode";
  return [
    intro,
    "Apply design principles when choosing helpers:",
    "  SOLID: SRP (one helper = one job), OCP (extend via composition, not mutation), LSP (helpers are predictable), DIP (depend on helpers, not raw stdlib), ISP (use only what you need).",
    "  DRY: reuse helpers instead of rewriting logic; duplication breeds inconsistency and bugs.",
    "  KISS: pick the simplest helper that fits -- clear logic over clever abstraction.",
    "  YAGNI: do not invent wrappers for hypothetical needs; build only what the current task demands.",
    "  SoC: helpers handle I/O and low-level logic; your script handles orchestration.",
    "  Fail Fast: helpers validate inputs early and fail with clear errors -- never silently swallow failures.",
    mapping,
  ].join("\n");
}

