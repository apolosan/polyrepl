// src/repl/luajit-probe.ts
// RF-LJ-01..03 / RNF-LJ-01: LuaJIT detection + version probe.
// Plan reference: docs/LUAJIT_DEVELOPMENT_PLAN.html (Marco 1).
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";

export interface LuaJitProbe {
  version: string;
  path: string;
}

export interface DetectOptions {
  paths: string[];
  timeoutMs?: number;
  envPath?: string;
}

const DEFAULT_TIMEOUT_MS = 2000;

/** Detect the first available LuaJIT binary in `paths`. Returns null on miss. */
export async function detectLuaJit(opts: DetectOptions): Promise<LuaJitProbe | null> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  for (const p of opts.paths) {
    try {
      const stat = await fs.stat(p);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }
    const banner = await probeBinary(p, timeoutMs);
    if (banner === null) continue;
    const version = parseVersion(banner);
    if (version === null) continue;
    return { version, path: p };
  }
  return null;
}

function probeBinary(path: string, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const child = spawn(path, ["-v"], { stdio: ["ignore", "pipe", "pipe"] });
    let stderrBuf = "";
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
      resolve(null);
    }, timeoutMs);
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });
    child.on("error", () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(stderrBuf);
    });
  });
}

/** Match `LuaJIT 2.1.1741732111` or `LuaJIT 2.1.0-beta3` style banners. */
export function parseVersion(banner: string): string | null {
  const m = banner.match(/LuaJIT\s+(\d+\.\d+(?:\.\d+)?(?:[^\s]*)?)/);
  return m ? m[1]! : null;
}
