// src/repl/toolchain-bootstrap.ts
//
// RF-BIN-01..RF-BIN-12: automatic provisioning of the Julia and SBCL
// toolchains so a plain `pi install npm:polyrepl` (or any package install)
// yields a working JULIAREPL/LISPREPL without a manual `apt-get`/`brew` step.
//
// Design constraints:
//   - NEVER fatal: every failure is returned as a report/notice; a broken
//     download can never break an install or a session.
//   - Idempotent + throttled: a successful provisioning is reused from the
//     state file; a FAILED attempt is not retried within RETRY_WINDOW_MS
//     unless the caller forces it (explicit `/polyrepl binaries install`).
//   - Process-locked: concurrent pi sessions share one download.
//   - User-scoped: toolchains live outside the project (XDG data dir), so the
//     same install serves every project. The state file records the absolute
//     binary paths and is re-applied to `POLYREPL_JULIA` / `POLYREPL_SBCL`
//     (the overrides the runtime discovery already honours).
//   - Opt-out: POLYREPL_AUTOINSTALL_BINARIES=0 disables the background
//     bootstrap (explicit `/polyrepl binaries install` still works).
//   - Per-tool URL overrides: POLYREPL_JULIA_URL / POLYREPL_SBCL_URL.
//
// Strategies per tool, in order: existing binary on PATH -> system package
// manager (brew/apt-get/juliaup) -> pinned official tarball. On Windows the
// tarball map is empty (no official SBCL binary in this project's contract)
// and the report explains it instead of guessing.

import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { t } from "../i18n/index.js";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ToolId = "julia" | "sbcl";

export interface ToolchainTarget {
  id: ToolId;
  /** Pinned upstream version (the state + directory name use it). */
  version: string;
  url: string;
  archive: "tar.gz" | "tar.bz2";
  /** Directory name under the toolchain root after extraction. */
  dirName: string;
  /** Relative binary path inside the extracted/installed layout. */
  binRelPath: string;
  /** Whether the archive is installed through its own install.sh (SBCL). */
  installScript?: boolean;
}

export interface ProvisionStateEntry {
  path?: string;
  version?: string;
  strategy?: string;
  installed_at?: string;
  last_attempt_at?: string;
  last_error?: string;
}

export interface ProvisionState {
  version: 1;
  tools: Partial<Record<ToolId, ProvisionStateEntry>>;
}

export type ProvisionPhase = "check" | "manager" | "download" | "extract" | "install" | "ready" | "failed" | "skip";

export interface ProvisionProgress {
  tool: ToolId;
  phase: ProvisionPhase;
  message: string;
  /** 0..1 when the download reports a total size. */
  fraction?: number;
}

export type ToolStatus = "ready" | "installed" | "skipped" | "failed";

export interface ToolResult {
  tool: ToolId;
  status: ToolStatus;
  path?: string;
  version?: string;
  strategy?: string;
  reason?: string;
}

export interface ProvisionReport {
  root: string;
  results: ToolResult[];
  state: ProvisionState;
}

export interface ProvisionDeps {
  platform: NodeJS.Platform;
  arch: string;
  env: NodeJS.ProcessEnv;
  home: string;
  now: () => number;
  fs: {
    existsSync: typeof existsSync;
    mkdirSync: typeof mkdirSync;
    readFileSync: typeof readFileSync;
    writeFileSync: typeof writeFileSync;
    rmSync: typeof rmSync;
    renameSync: typeof renameSync;
    statSync: typeof statSync;
    readdirSync: typeof readdirSync;
  };
  /** Streams `url` into `dest`; must throw on HTTP/network failure. */
  fetchToFile: (url: string, dest: string, opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal }) => Promise<void>;
  run: (cmd: string, args: string[], opts?: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<{ code: number; stdout: string; stderr: string }>;
  which: (bin: string) => string | null;
}

export const JULIA_VERSION = "1.10.10";
export const SBCL_VERSION = "2.4.0";

/** Failed attempts are not retried for this long unless forced. */
export const RETRY_WINDOW_MS = 6 * 60 * 60 * 1000;
/** A provisioning lock older than this is considered stale and reclaimed. */
export const LOCK_STALE_MS = 30 * 60 * 1000;
export const STATE_FILE_NAME = "state.json";
export const LOCK_FILE_NAME = ".lock";

// ---------------------------------------------------------------------------
// Pure resolvers
// ---------------------------------------------------------------------------

/** Opt-out switch for the BACKGROUND bootstrap (explicit install ignores it). */
export function isAutoProvisionDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.POLYREPL_AUTOINSTALL_BINARIES ?? "").trim().toLowerCase();
  return raw === "0" || raw === "false" || raw === "off" || raw === "no";
}

/** User-scoped toolchain root (XDG data dir, %LOCALAPPDATA% on Windows). */
export function toolchainRoot(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string | null {
  const override = (env.POLYREPL_TOOLCHAIN_DIR ?? "").trim();
  if (override !== "") return resolve(override);
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, "polyrepl", "toolchains");
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? (home ? join(home, "AppData", "Local") : "");
    return local ? join(local, "polyrepl", "toolchains") : null;
  }
  if (!home) return null;
  return join(home, ".local", "share", "polyrepl", "toolchains");
}

/** Pinned target per platform/arch; empty when no official build is known. */
export function resolveTargets(
  platform: NodeJS.Platform,
  arch: string,
  env: NodeJS.ProcessEnv = process.env,
): ToolchainTarget[] {
  const overrides: Record<ToolId, string | undefined> = {
    julia: env.POLYREPL_JULIA_URL,
    sbcl: env.POLYREPL_SBCL_URL,
  };
  const julia = (dirKey: string, fileTag: string): ToolchainTarget => ({
    id: "julia",
    version: JULIA_VERSION,
    url: overrides.julia?.trim() || `https://julialang-s3.julialang.org/bin/${platform === "darwin" ? "mac" : "linux"}/${dirKey}/1.10/julia-${JULIA_VERSION}-${fileTag}.tar.gz`,
    archive: "tar.gz",
    dirName: `julia-${JULIA_VERSION}`,
    binRelPath: join("bin", platform === "win32" ? "julia.exe" : "julia"),
  });
  const sbclBase = `https://downloads.sourceforge.net/project/sbcl/sbcl/${SBCL_VERSION}`;
  const sbcl = (slug: string): ToolchainTarget => ({
    id: "sbcl",
    version: SBCL_VERSION,
    url: overrides.sbcl?.trim() || `${sbclBase}/sbcl-${SBCL_VERSION}-${slug}-binary.tar.bz2`,
    archive: "tar.bz2",
    dirName: `sbcl-${SBCL_VERSION}`,
    binRelPath: join("bin", platform === "win32" ? "sbcl.exe" : "sbcl"),
    installScript: true,
  });

  if (platform === "linux") {
    if (arch === "x64") return [julia("x64", "linux-x86_64"), sbcl("x86-64-linux")];
    if (arch === "arm64") return [julia("aarch64", "linux-aarch64"), sbcl("arm64-linux")];
    return [];
  }
  if (platform === "darwin") {
    if (arch === "x64") return [julia("x64", "mac64"), sbcl("x86-64-darwin")];
    if (arch === "arm64") return [julia("aarch64", "macaarch64"), sbcl("arm64-darwin")];
    return [];
  }
  return [];
}

export function stateFilePath(root: string): string {
  return join(root, STATE_FILE_NAME);
}

export function toolDir(root: string, target: ToolchainTarget): string {
  return join(root, target.dirName);
}

export function toolBinPath(root: string, target: ToolchainTarget): string {
  return join(toolDir(root, target), target.binRelPath);
}

export function readProvisionState(root: string, deps: ProvisionDeps = defaultDeps()): ProvisionState {
  const file = stateFilePath(root);
  try {
    if (!deps.fs.existsSync(file)) return { version: 1, tools: {} };
    const parsed = JSON.parse(deps.fs.readFileSync(file, "utf8")) as ProvisionState;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1 || typeof parsed.tools !== "object") {
      return { version: 1, tools: {} };
    }
    return parsed;
  } catch {
    return { version: 1, tools: {} };
  }
}

export function writeProvisionState(root: string, state: ProvisionState, deps: ProvisionDeps = defaultDeps()): void {
  deps.fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = stateFilePath(root);
  const tmp = `${file}.${process.pid}.tmp`;
  deps.fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
  deps.fs.renameSync(tmp, file);
}

/** Env key per tool: the override the REPLs read to find the provisioned binary. */
const TOOL_ENV_KEY: Record<ToolId, string> = { julia: "POLYREPL_JULIA", sbcl: "POLYREPL_SBCL" };

/**
 * Apply the recorded binary paths to POLYREPL_JULIA / POLYREPL_SBCL.
 * Existing env values always win (a user override is authoritative).
 * Returns the tools whose env was actually set.
 */
export function applyProvisionedEnv(env: NodeJS.ProcessEnv = process.env, deps: ProvisionDeps = defaultDeps()): ToolId[] {
  const root = toolchainRoot(env, deps.home, deps.platform);
  if (!root) return [];
  const state = readProvisionState(root, deps);
  const applied: ToolId[] = [];
  for (const tool of ["julia", "sbcl"] as ToolId[]) {
    const entry = state.tools[tool];
    const path = entry?.path;
    if (!path || env[TOOL_ENV_KEY[tool]]) continue;
    try {
      if (!deps.fs.existsSync(path)) continue;
    } catch {
      continue;
    }
    env[TOOL_ENV_KEY[tool]] = path;
    applied.push(tool);
  }
  return applied;
}

/** True when the tool must be skipped because a recent failure is still cooling down. */
export function isThrottled(entry: ProvisionStateEntry | undefined, nowMs: number, windowMs: number = RETRY_WINDOW_MS): boolean {
  if (!entry?.last_error || !entry.last_attempt_at) return false;
  const attempted = Date.parse(entry.last_attempt_at);
  if (!Number.isFinite(attempted)) return false;
  return nowMs - attempted < windowMs;
}

// ---------------------------------------------------------------------------
// Default (production) dependencies
// ---------------------------------------------------------------------------

function runProcess(
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    let done = false;
    const child = spawn(cmd, args, {
      cwd: opts?.cwd,
      env: opts?.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => { stdout += String(d); });
    child.stderr?.on("data", (d) => { stderr += String(d); });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
      resolvePromise({ code: 124, stdout, stderr: stderr || "timeout" });
    }, opts?.timeoutMs ?? 15 * 60 * 1000);
    child.on("error", (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code: 127, stdout, stderr: String(error.message || error) });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

function whichSync(bin: string): string | null {
  const isWin = process.platform === "win32";
  const paths = (process.env.PATH ?? "").split(isWin ? ";" : ":").filter(Boolean);
  const exts = isWin ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of paths) {
    for (const ext of exts) {
      const candidate = join(dir, bin + ext);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch { /* keep looking */ }
    }
  }
  return null;
}

async function fetchToFileDefault(
  url: string,
  dest: string,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal },
): Promise<void> {
  const globalFetch = (globalThis as { fetch?: typeof fetch }).fetch;
  if (typeof globalFetch !== "function") throw new Error("global fetch unavailable (Node >= 18 required)");
  const res = await globalFetch(url, { redirect: "follow", signal: opts.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(dest, buf);
    opts.onProgress?.(1);
    return;
  }
  const total = Number(res.headers.get("content-length") ?? 0);
  let received = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      if (total > 0) opts.onProgress?.(Math.min(1, received / total));
      cb(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as never), counter, createWriteStream(dest));
  opts.onProgress?.(1);
}

function defaultDeps(): ProvisionDeps {
  return {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    home: (() => {
      try { return homedir(); } catch { return ""; }
    })(),
    now: () => Date.now(),
    fs: { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync, statSync, readdirSync },
    fetchToFile: fetchToFileDefault,
    run: runProcess,
    which: whichSync,
  };
}

export { defaultDeps as _defaultProvisionDeps };

// ---------------------------------------------------------------------------
// Locking
// ---------------------------------------------------------------------------

function acquireLock(root: string, deps: ProvisionDeps): (() => void) | null {
  deps.fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const lock = join(root, LOCK_FILE_NAME);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      deps.fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date(deps.now()).toISOString() }), { flag: "wx", mode: 0o600 });
      return () => {
        try { deps.fs.rmSync(lock, { force: true }); } catch { /* best effort */ }
      };
    } catch {
      // Lock exists: reclaim when stale, otherwise give up.
      try {
        const age = deps.now() - deps.fs.statSync(lock).mtimeMs;
        if (age > LOCK_STALE_MS) {
          deps.fs.rmSync(lock, { force: true });
          continue;
        }
      } catch { /* fall through to give up */ }
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Provisioning
// ---------------------------------------------------------------------------

export interface ProvisionOptions {
  tools?: ToolId[];
  /** Ignore the retry window (explicit user action). */
  force?: boolean;
  onProgress?: (event: ProvisionProgress) => void;
  signal?: AbortSignal;
}

async function tryManager(
  target: ToolchainTarget,
  deps: ProvisionDeps,
  progress: (phase: ProvisionPhase, message: string) => void,
): Promise<{ path: string; version?: string; strategy: string } | null> {
  const { platform } = deps;
  if (platform === "darwin" && deps.which("brew")) {
    const formula = target.id === "julia" ? "julia" : "sbcl";
    progress("manager", `brew install ${formula}`);
    const install = await deps.run("brew", ["install", formula], { timeoutMs: 30 * 60 * 1000 });
    if (install.code === 0) {
      const prefix = await deps.run("brew", ["--prefix", formula], { timeoutMs: 60_000 });
      const prefixPath = prefix.stdout.trim();
      const candidate = prefixPath ? join(prefixPath, "bin", target.id === "julia" ? "julia" : "sbcl") : "";
      if (candidate && deps.fs.existsSync(candidate)) {
        return { path: candidate, strategy: "brew" };
      }
    }
    progress("manager", `brew install ${formula} failed`);
  }
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (target.id === "sbcl" && isRoot) {
    const mgr = deps.which("apt-get") ? "apt-get" : deps.which("dnf") ? "dnf" : deps.which("yum") ? "yum" : null;
    if (mgr) {
      const args = ["install", "-y", "sbcl"];
      progress("manager", `${mgr} ${args.join(" ")}`);
      const result = await deps.run(mgr, args, { timeoutMs: 15 * 60 * 1000 });
      if (result.code === 0) {
        const found = deps.which("sbcl");
        if (found) return { path: found, strategy: mgr };
      }
    }
  }
  if (target.id === "julia" && deps.which("juliaup")) {
    progress("manager", "juliaup add 1.10");
    const add = await deps.run("juliaup", ["add", "1.10"], { timeoutMs: 30 * 60 * 1000 });
    if (add.code === 0) {
      const found = deps.which("julia");
      if (found) return { path: found, strategy: "juliaup" };
    }
  }
  return null;
}

async function provisionOne(
  target: ToolchainTarget,
  root: string,
  state: ProvisionState,
  opts: ProvisionOptions,
  deps: ProvisionDeps,
): Promise<ToolResult> {
  const progress = (phase: ProvisionPhase, message: string, fraction?: number): void =>
    opts.onProgress?.({ tool: target.id, phase, message, ...(fraction !== undefined ? { fraction } : {}) });
  const entry = state.tools[target.id];

  // 1. Already provisioned by a previous run.
  if (entry?.path) {
    try {
      if (deps.fs.existsSync(entry.path)) {
        progress("ready", `reusing ${entry.path}`);
        return { tool: target.id, status: "ready", path: entry.path, version: entry.version, strategy: entry.strategy ?? "state" };
      }
    } catch { /* fall through to re-provision */ }
  }

  // 2. Already on PATH (system or package manager). Persist the finding so
  // `applyProvisionedEnv` and `/polyrepl binaries status` see it too.
  const onPath = deps.which(target.id);
  if (onPath) {
    progress("ready", `found on PATH: ${onPath}`);
    state.tools[target.id] = { ...entry, path: onPath, strategy: "path", installed_at: entry?.installed_at ?? new Date(deps.now()).toISOString() };
    delete state.tools[target.id]?.last_error;
    writeProvisionState(root, state, deps);
    return { tool: target.id, status: "ready", path: onPath, strategy: "path" };
  }

  // 3. Retry throttle (failed recently).
  if (!opts.force && isThrottled(entry, deps.now())) {
    progress("skip", `retry window active (last error: ${entry?.last_error ?? "unknown"})`);
    return { tool: target.id, status: "skipped", reason: entry?.last_error ?? "retry window" };
  }

  state.tools[target.id] = { ...entry, last_attempt_at: new Date(deps.now()).toISOString() };
  delete state.tools[target.id]?.last_error;
  writeProvisionState(root, state, deps);

  // 4. Package managers.
  try {
    const managed = await tryManager(target, deps, (phase, message) => progress(phase, message));
    if (managed) {
      state.tools[target.id] = {
        ...state.tools[target.id],
        path: managed.path,
        version: managed.version ?? target.version,
        strategy: managed.strategy,
        installed_at: new Date(deps.now()).toISOString(),
      };
      writeProvisionState(root, state, deps);
      return { tool: target.id, status: "installed", path: managed.path, version: managed.version ?? target.version, strategy: managed.strategy };
    }
  } catch (error) {
    progress("manager", `manager strategy failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 5. Pinned tarball.
  if (!target.url) {
    const reason = "no official build for this platform/arch";
    state.tools[target.id] = { ...state.tools[target.id], last_error: reason };
    writeProvisionState(root, state, deps);
    progress("failed", reason);
    return { tool: target.id, status: "failed", reason };
  }

  const downloadDir = join(root, "downloads");
  const archiveName = target.url.split("/").pop() ?? `${target.id}.archive`;
  const archivePath = join(downloadDir, archiveName);
  const staging = join(root, `.staging-${target.id}-${process.pid}`);
  try {
    deps.fs.mkdirSync(downloadDir, { recursive: true, mode: 0o700 });
    if (!deps.fs.existsSync(archivePath)) {
      progress("download", target.url, 0);
      await deps.fetchToFile(target.url, `${archivePath}.part`, {
        ...(opts.signal ? { signal: opts.signal } : {}),
        onProgress: (fraction) => progress("download", `${archiveName} ${(fraction * 100).toFixed(0)}%`, fraction),
      });
      deps.fs.renameSync(`${archivePath}.part`, archivePath);
    } else {
      progress("download", `using cached ${archiveName}`, 1);
    }

    const tarFlag = target.archive === "tar.gz" ? "-xzf" : "-xjf";
    deps.fs.rmSync(staging, { recursive: true, force: true });
    deps.fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    progress("extract", `tar ${tarFlag} ${archiveName}`);
    const extracted = await deps.run("tar", [tarFlag, archivePath, "-C", staging], { timeoutMs: 10 * 60 * 1000 });
    if (extracted.code !== 0) throw new Error(`tar failed: ${extracted.stderr.trim().slice(0, 300)}`);

    const installDir = toolDir(root, target);

    if (target.installScript) {
      const children = deps.fs.readdirSync(staging).filter((name) => {
        try { return deps.fs.statSync(join(staging, name)).isDirectory(); } catch { return false; }
      });
      const sourceRoot = children.length > 0 ? join(staging, children[0]!) : staging;
      progress("install", "install.sh");
      deps.fs.mkdirSync(installDir, { recursive: true, mode: 0o700 });
      const installed = await deps.run("sh", ["install.sh"], {
        cwd: sourceRoot,
        env: { ...deps.env, INSTALL_ROOT: installDir },
        timeoutMs: 5 * 60 * 1000,
      });
      if (installed.code !== 0) throw new Error(`install.sh failed: ${installed.stderr.trim().slice(0, 300)}`);
    } else {
      const children = deps.fs.readdirSync(staging).filter((name) => {
        try { return deps.fs.statSync(join(staging, name)).isDirectory(); } catch { return false; }
      });
      const sourceRoot = children.length === 1 ? join(staging, children[0]!) : staging;
      deps.fs.rmSync(installDir, { recursive: true, force: true });
      deps.fs.renameSync(sourceRoot, installDir);
    }

    const bin = toolBinPath(root, target);
    if (!deps.fs.existsSync(bin)) throw new Error(`binary missing after install: ${bin}`);

    state.tools[target.id] = {
      ...state.tools[target.id],
      path: bin,
      version: target.version,
      strategy: "tarball",
      installed_at: new Date(deps.now()).toISOString(),
    };
    delete state.tools[target.id]?.last_error;
    writeProvisionState(root, state, deps);
    progress("ready", bin);
    return { tool: target.id, status: "installed", path: bin, version: target.version, strategy: "tarball" };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    state.tools[target.id] = { ...state.tools[target.id], last_error: reason };
    writeProvisionState(root, state, deps);
    progress("failed", reason);
    return { tool: target.id, status: "failed", reason };
  } finally {
    try { deps.fs.rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

/**
 * Provision the requested tools. NEVER throws: every outcome is a ToolResult.
 * The process-wide lock serializes concurrent sessions; the state file makes
 * the operation idempotent.
 */
export async function provision(
  opts: ProvisionOptions = {},
  deps: ProvisionDeps = defaultDeps(),
): Promise<ProvisionReport> {
  const root = toolchainRoot(deps.env, deps.home, deps.platform);
  const requested = opts.tools ?? (["julia", "sbcl"] as ToolId[]);
  if (!root) {
    return {
      root: "",
      results: requested.map((tool) => ({ tool, status: "failed" as const, reason: "no user data directory (HOME/XDG_DATA_HOME missing)" })),
      state: { version: 1, tools: {} },
    };
  }
  const state = readProvisionState(root, deps);
  const targets = resolveTargets(deps.platform, deps.arch, deps.env).filter((target) => requested.includes(target.id));

  const unlock = acquireLock(root, deps);
  if (!unlock) {
    return {
      root,
      results: requested.map((tool) => ({ tool, status: "skipped" as const, reason: "another provisioning process holds the lock" })),
      state,
    };
  }
  try {
    const results: ToolResult[] = [];
    for (const target of targets) {
      results.push(await provisionOne(target, root, state, opts, deps));
    }
    // Requested tools without a target for this platform are reported as failures.
    for (const tool of requested) {
      if (!targets.some((target) => target.id === tool)) {
        results.push({ tool, status: "failed", reason: "no official build for this platform/arch" });
      }
    }
    // RF-BIN-05/RF-BIN-07: the provisioner is AUTHORITATIVE for the tools it
    // resolves in this call — the resolved path is exported to the env.
    // RF-BIN-09: EXCEPT when the operator already owns the variable. The check runs
    // BEFORE the assignment: exporting first and deferring to `applyProvisionedEnv`
    // afterwards destroyed the user's POLYREPL_JULIA / POLYREPL_SBCL override.
    for (const result of results) {
      if (result.status !== "ready" && result.status !== "installed") continue;
      if (!result.path) continue;
      if (deps.env[TOOL_ENV_KEY[result.tool]]) continue;
      deps.env[TOOL_ENV_KEY[result.tool]] = result.path;
    }
    applyProvisionedEnv(deps.env, deps);
    return { root, results, state: readProvisionState(root, deps) };
  } finally {
    unlock();
  }
}

// ---------------------------------------------------------------------------
// Background bootstrap (session_start) + command surface
// ---------------------------------------------------------------------------

let bootstrapping: Promise<unknown> | null = null;

/**
 * RF-BIN-AUTO: fire-and-forget provisioning used by `session_start`. Applies
 * any previously recorded paths to the environment immediately, then (unless
 * opted out) provisions in the background. Never awaited by the caller.
 */
export function autoProvisionToolchains(opts: { onNotice?: (message: string) => void } = {}): void {
  applyProvisionedEnv();
  if (isAutoProvisionDisabled()) return;
  // Never start real downloads under a test runner: some suites fire
  // session_start against the real extension factory. Explicit
  // `/polyrepl binaries install` and the CLI remain available to tests.
  if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") return;
  if (bootstrapping) return;
  // A tool the USER already pointed at is authoritative (RF-BIN-09): it is not
  // re-provisioned and its override is never overwritten.
  const tools = (["julia", "sbcl"] as ToolId[]).filter((tool) => !process.env[TOOL_ENV_KEY[tool]]);
  if (tools.length === 0) return;
  bootstrapping = provision({ tools })
    .then((report) => {
      const failed = report.results.filter((result) => result.status === "failed");
      if (failed.length > 0) {
        opts.onNotice?.(t("binaries.auto.failed", { tools: failed.map((result) => result.tool).join(", ") }));
      }
    })
    .catch(() => { /* provisioning never breaks a session */ })
    .finally(() => { bootstrapping = null; });
}

/** Test isolation: forget the in-flight promise. */
/** State-file key written by scripts/postinstall.mjs (TOOLSURF-F07). */
export const POSTINSTALL_MARKER_KEY = "__polyrepl_binaries_postinstall__";

/** Best-effort read of the postinstall outcome marker (never throws). */
function readPostinstallMarker(projectRoot: string, deps: ProvisionDeps): string | undefined {
  try {
    const file = join(projectRoot, ".agent", "polyrepl-state.json");
    if (!deps.fs.existsSync(file)) return undefined;
    const data = JSON.parse(deps.fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    const v = data[POSTINSTALL_MARKER_KEY];
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}
/** `/polyrepl binaries install|status` implementation. */
export async function handleBinariesSubcommand(
  sub: string[],
  opts: { onProgress?: (event: ProvisionProgress) => void; deps?: Partial<ProvisionDeps>; projectRoot?: string } = {},
): Promise<{ ok: boolean; message: string }> {
  const deps: ProvisionDeps = { ...defaultDeps(), ...(opts.deps ?? {}) };
  const action = (sub[0] ?? "").toLowerCase();
  const root = toolchainRoot(deps.env, deps.home, deps.platform);
  if (action === "status") {
    if (!root) return { ok: false, message: t("binaries.usage") };
    const state = readProvisionState(root, deps);
    const lines = [t("binaries.status.header"), `root=${root}`];
    for (const tool of ["julia", "sbcl"] as ToolId[]) {
      const entry = state.tools[tool];
      const path = entry?.path ?? "";
      let present = false;
      if (path !== "") {
        try { present = deps.fs.existsSync(path); } catch { present = false; }
      }
      lines.push(
        `${tool}: ${present ? path : t("binaries.status.missing")}` +
          (entry?.strategy ? ` (${entry.strategy}${entry.version ? ` ${entry.version}` : ""})` : ""),
      );
      if (entry?.last_error) lines.push(`  last_error: ${entry.last_error}`);
    }
    // TOOLSURF-F07: surface the install-hook outcome recorded by postinstall.
    const marker = readPostinstallMarker(opts.projectRoot ?? process.cwd(), deps);
    if (marker !== undefined) lines.push(`postinstall: ${marker}`);
    return { ok: true, message: lines.join("\n") };
  }
  if (action === "install" || action === "on" || action === "") {
    const report = await provision({ force: true, ...(opts.onProgress ? { onProgress: opts.onProgress } : {}) }, deps);
    const installed = report.results.filter((result) => result.status === "installed").map((result) => result.tool).join(", ");
    const ready = report.results.filter((result) => result.status === "ready").map((result) => result.tool).join(", ");
    const failed = report.results.filter((result) => result.status === "failed");
    const summary = t("binaries.install.done", {
      installed: installed || "—",
      ready: ready || "—",
      failed: failed.length > 0 ? failed.map((result) => `${result.tool} (${result.reason ?? "unknown"})`).join("; ") : "—",
    });
    return { ok: failed.length === 0, message: `${summary}${root ? `\nroot=${root}` : ""}` };
  }
  return { ok: false, message: t("binaries.usage") };
}
