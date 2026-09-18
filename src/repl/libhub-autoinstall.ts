// src/repl/libhub-autoinstall.ts — RF-901..RF-905 / RF-908 / RF-911..RF-913.
//
// SYNCHRONOUS provisioning of the PYREPL environment. The user order of 2026-09-16 removed the
// asynchronous design (kick / detached worker / lock / session hook / kernel boot line) because it was
// "complicada e indesejável", and asked for three things:
//
//   0. libraries installed automatically when the extension is installed — pi has NO install hook and
//      runs npm with --ignore-scripts, so the earliest reliable trigger is the FIRST session_start; the
//      run is synchronous, visible, once per extension version and recorded by a sentinel;
//   1. `/polyrepl libraries install|status` — the user WAITS for the install (this module blocks);
//   2. orientation: `libraryGuidanceLines()` feeds the tool description so every polyrepl turn leaves
//      the agent knowing which library to use and how (details behind `helpers.libs.*`).
//
// Persistence: the verified overlay (.agent/libhub/autoinstall.requirements.txt armed by .ready) is
// handed to every `uv run` boot, so the sync install survives an environment rebuild. Nothing here ever
// starts a background process.
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { t } from "../i18n/index.js";

export const LIBHUB_DIR_REL = path.join(".agent", "libhub");
export const LIBHUB_OVERLAY_REL = path.join(LIBHUB_DIR_REL, "autoinstall.requirements.txt");
export const LIBHUB_READY_REL = path.join(LIBHUB_DIR_REL, "autoinstall.ready");
export const LIBHUB_STATE_REL = path.join(LIBHUB_DIR_REL, "autoinstall.json");
/** RF-1010: env var the command writes into the child it spawns — the only installation entry point. */
export const INSTALL_TOKEN_ENV = "PYREPL_LIBHUB_INSTALL_TOKEN";
/** Bounded excerpt kept from a failed child, so a message stays one line and token-cheap. */
export const ERROR_MAX = 400;

export interface InstallSummary {
  action: string;
  installed: string[];
  failed: string[];
  deferred: string[];
  already_present: string[];
  overlay_ready: boolean;
  message?: string;
}

export interface InstallDeps {
  spawnSync?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
  which?: (bin: string) => string | undefined;
  env?: NodeJS.ProcessEnv;
  version?: string;
}

export interface InstallDeps {
  spawnSync?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
  which?: (bin: string) => string | undefined;
  env?: NodeJS.ProcessEnv;
  version?: string;
  /** RF-1009: NDJSON progress event sink, called as the child streams (throttling is the caller's job). */
  onEvent?: (event: Record<string, unknown>) => void;
  /** Test seam: replace the streaming child (must expose stdout/on/kill). */
  spawnStream?: (bin: string, args: string[], opts: Record<string, unknown>) => unknown;
}

export interface CommandResult {
  changed: boolean;
  message: string;
}

function fileExists(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function requirementsTxtPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "python", "requirements.txt");
}

function pythonSrcDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "python");
}

function defaultWhich(bin: string): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      /* keep looking */
    }
  }
  return undefined;
}

/** RF-905: absolute overlay path when — and only when — the install verified it. */
export function readLibhubOverlay(projectRoot: string): string | undefined {
  try {
    const overlay = path.resolve(projectRoot, LIBHUB_OVERLAY_REL);
    const ready = path.resolve(projectRoot, LIBHUB_READY_REL);
    if (!fileExists(overlay) || !fileExists(ready)) return undefined;
    return overlay;
  } catch {
    return undefined;
  }
}

/** RF-905: append `--with-requirements <overlay>` to a `uv run ...` argv; never mutates the input. */
export function withLibhubOverlay(args: string[], projectRoot: string): string[] {
  const overlay = readLibhubOverlay(projectRoot);
  return overlay ? [...args, "--with-requirements", overlay] : [...args];
}

/** RF-901: the command that installs INTO the interpreter that owns the kernel. uv first, else python. */
export function installCommand(projectRoot: string, requirementsTxt: string,
                               deps: Pick<InstallDeps, "which"> = {}): { bin: string; args: string[] } {
  const which = deps.which ?? defaultWhich;
  const uv = which("uv");
  const tail = ["-m", "libhub", "autoinstall", "--install", "--project-root", path.resolve(projectRoot)];
  if (uv) {
    return { bin: uv,
             args: ["run", "--no-project", "--with-requirements", requirementsTxt, "python", ...tail] };
  }
  return { bin: "python3", args: tail };
}

function gateRefusal(env: NodeJS.ProcessEnv): string | undefined {
  if (env.PYREPL_LIBHUB_AUTOINSTALL === "0" || env.PYREPL_LIBHUB_ENABLED === "0" ||
      env.PYREPL_LIBHUB_POLICY === "off") {
    return "disabled";
  }
  if (env.PYREPL_LIBHUB_HERMETIC === "1") return "hermetic";
  return undefined;
}

function emptySummary(action: string, message = ""): InstallSummary {
  return { action, installed: [], failed: [], deferred: [], already_present: [], overlay_ready: false,
           message };
}

/** Parse the last JSON line of the install CLI (it prints exactly one). */
function parseSummary(raw: string): InstallSummary | undefined {
  const lines = String(raw ?? "").trim().split("\n").filter((line) => line.trim().startsWith("{"));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]!) as Partial<InstallSummary>;
      if (parsed && typeof parsed.action === "string") {
        return {
          action: parsed.action,
          installed: parsed.installed ?? [],
          failed: parsed.failed ?? [],
          deferred: parsed.deferred ?? [],
          already_present: parsed.already_present ?? [],
          overlay_ready: Boolean(parsed.overlay_ready),
        };
      }
    } catch {
      /* try the previous line */
    }
  }
  return undefined;
}

/**
 * RF-901: run the installer and WAIT. Returns a summary; never throws, never detaches.
 */
export function runInstallSync(projectRoot: string, deps: InstallDeps = {}): InstallSummary {
  const env = deps.env ?? process.env;
  const refusal = gateRefusal(env);
  if (refusal) return emptySummary(refusal);
  try {
    const spawn = (deps.spawnSync ?? nodeSpawnSync) as (
      bin: string, args: string[], opts: Record<string, unknown>) => {
        status?: number | null; stdout?: string | null; stderr?: string | null };
    const { bin, args } = installCommand(projectRoot, requirementsTxtPath(), deps);
    const result = spawn(bin, args, {
      cwd: path.resolve(projectRoot),
      env: { ...env, PYTHONPATH: pythonSrcDir(), [INSTALL_TOKEN_ENV]: "1" },
      encoding: "utf8",
      timeout: 1_800_000,
    });
    const status = result?.status ?? 1;
    const stdout = String(result?.stdout ?? "");
    const stderr = String(result?.stderr ?? "");
    const parsed = parseSummary(stdout);
    if (parsed) {
      return status === 0 ? parsed : { ...parsed, action: parsed.action === "completed" ? "partial" : parsed.action };
    }
    const excerpt = (stderr || stdout || "install failed").replace(/\s+/g, " ").trim().slice(0, ERROR_MAX);
    return emptySummary(status === 0 ? "completed" : "error", excerpt);
  } catch (error) {
    const message = String((error as Error)?.message ?? error).replace(/\s+/g, " ").slice(0, ERROR_MAX);
    return emptySummary("error", message);
  }
}

/**
 * RF-1009: run the installer and WAIT, but stream its NDJSON progress so a TUI footer can render a live
 * bar. The command still resolves only when the child exits (the user waits), while `onEvent` fires per
 * step; the final JSON line is the same summary the synchronous path returns.
 */
export function runInstallStreaming(projectRoot: string, deps: InstallDeps = {}): Promise<InstallSummary> {
  const env = deps.env ?? process.env;
  const refusal = gateRefusal(env);
  if (refusal) return Promise.resolve(emptySummary(refusal));
  const { bin, args } = installCommand(projectRoot, requirementsTxtPath(), deps);
  const spawn = (deps.spawnStream ?? nodeSpawn) as (b: string, a: string[], o: Record<string, unknown>) =>
    { stdout?: { on(e: string, cb: (chunk: unknown) => void): void };
      on(e: string, cb: (arg: unknown) => void): void;
      kill(signal?: string): void };
  return new Promise<InstallSummary>((resolve) => {
    let buffer = "";
    let finalSummary: InstallSummary | undefined;
    let settled = false;
    const finish = (summary: InstallSummary): void => {
      if (settled) return;
      settled = true;
      resolve(summary);
    };
    try {
      const child = spawn(bin, args, {
        cwd: path.resolve(projectRoot),
        env: { ...env, PYTHONPATH: pythonSrcDir(), [INSTALL_TOKEN_ENV]: "1" },
      });
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* already gone */ }
        finish(emptySummary("error", "install timeout"));
      }, 1_800_000);
      child.stdout?.on("data", (chunk: unknown) => {
        buffer += String(chunk);
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const text = line.trim();
          if (!text.startsWith("{")) continue;
          try {
            const parsed = JSON.parse(text) as Record<string, unknown>;
            const summary = parseSummary(text);
            if (summary) finalSummary = summary;
            deps.onEvent?.(parsed);
          } catch {
            /* a torn line is not an event */
          }
        }
      });
      child.on("error", () => { clearTimeout(timer); finish(emptySummary("error", "spawn failed")); });
      child.on("close", (code: unknown) => {
        clearTimeout(timer);
        if (finalSummary) return finish(code === 0 ? finalSummary : { ...finalSummary, action: "partial" });
        finish(emptySummary(code === 0 ? "completed" : "error", "install finished without a summary"));
      });
    } catch (error) {
      finish(emptySummary("error", String((error as Error)?.message ?? error).slice(0, ERROR_MAX)));
    }
  });
}

function readPackages(projectRoot: string): Record<string, { status?: string }> {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.resolve(projectRoot, LIBHUB_STATE_REL), "utf8"));
    const packages = (parsed as { packages?: unknown })?.packages;
    return packages && typeof packages === "object" ? (packages as Record<string, { status?: string }>) : {};
  } catch {
    return {};
  }
}

/**
 * RF-902/RF-903: `/polyrepl libraries install|status`. `install` blocks until the child finishes.
 */
export async function handleLibrariesSubcommand(args: string[], deps: InstallDeps & { projectRoot: string },
                                                ): Promise<CommandResult> {
  const action = (args[0] ?? "").toLowerCase();
  if (action !== "install" && action !== "status") {
    return { changed: false, message: t("libraries.usage") };
  }
  if (action === "status") {
    const packages = readPackages(deps.projectRoot);
    const counts: Record<string, number> = {};
    for (const row of Object.values(packages)) {
      const status = String(row?.status ?? "pending");
      counts[status] = (counts[status] ?? 0) + 1;
    }
    const total = Object.keys(packages).length;
    const rendered = Object.entries(counts).sort().map(([status, n]) => `${status}=${n}`).join(" ") || "none";
    return { changed: false,
             message: `${t("libraries.status.header")}\n${rendered} total=${total} ` +
                      `${t("libraries.status.ready")}=${readLibhubOverlay(deps.projectRoot) ? "yes" : "no"}` };
  }
  const summary = deps.onEvent
    ? await runInstallStreaming(deps.projectRoot, deps)
    : runInstallSync(deps.projectRoot, deps);
  if (summary.action === "disabled" || summary.action === "hermetic") {
    return { changed: false, message: `${t("libraries.install.blocked")} (${summary.action})` };
  }
  const installed = summary.installed.join(", ") || "-";
  const present = summary.already_present.length;
  const failed = summary.failed.join(", ") || "-";
  const base = t("libraries.install.done", { installed, present, failed });
  const message = summary.action === "error" && summary.message
    ? `${base}\n${summary.message}`
    : summary.message
      ? `${base}\n${summary.message}`
      : base;
  return { changed: summary.action !== "error", message };
}

/** RF-912: the one-line-per-library orientation the tool description carries every turn. */
export function libraryGuidanceLines(): string[] {
  return [
    "numpy=arrays+vectorized math", "scipy=algorithms (optimize/ODE/stats)",
    "pandas=labeled tables+time series", "scikit-learn=classical ML pipelines",
    "torch=tensors+autograd+GPU", "sympy=exact symbolic math", "numba=JIT for numeric loops",
    "langgraph=durable agent graphs", "keras=high-level multi-backend models",
    "tensorflow=serving+distributed training", "matplotlib=publication figures",
    "helper-first for tabular/stats: helpers.df, helpers.duck, helpers.stats",
  ];
}
