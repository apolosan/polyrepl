// src/repl/backend-sbcl.ts
// RF-LP-01..02 / RNF-LP-01: SBCL (Common Lisp 2.4 LTS) — discovery + preamble.
// Plan reference: docs/LISPREPL_DEVELOPMENT_PLAN.html (Marco 1).
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";

export interface SbclDiscovery {
  version: string;
  path: string;
}

export interface SbclDiscoveryOptions {
  paths: string[];
  probeTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 2000;

/** RF-LP-01/02: discover the first available sbcl binary. */
export async function discoverSbcl(opts: SbclDiscoveryOptions): Promise<SbclDiscovery | null> {
  const timeoutMs = opts.probeTimeoutMs ?? DEFAULT_TIMEOUT_MS;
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
    const child = spawn(path, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
      resolve(null);
    }, timeoutMs);
    const onChunk = (chunk: Buffer): void => { buf += chunk.toString("utf8"); };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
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
      resolve(buf);
    });
  });
}

/** Match `SBCL 2.4.1` (SBCL banner with version triple). */
export function parseVersion(banner: string): string | null {
  const m = banner.match(/SBCL\s+(\d+\.\d+(?:\.\d+)?(?:[^\s]*)?)/i);
  return m ? m[1]! : null;
}

/** RNF-LP-01: SBCL preamble seeding AGENT_STATE hash-table + JSON dump helper. */
export function sbclInitPreamble(version: string): string {
  return [
    "#?=sbcl=" + version + "=",
    "(defvar *polyrepl-agent-state* (make-hash-table :test 'equal))",
    "(defun polyrepl-dump (path)",
    "  (with-open-file (s path :direction :output :if-exists :supersede)",
    "    (let ((*print-pretty* nil))",
    "      (format s \"AGENT_STATE=\")",
    "      (format s \"{~{~S~^, ~}~}\" (alexandria:hash-table-alist *polyrepl-agent-state*))",
    "      (format s \"~%\")))",
    "(export 'polyrepl-dump :polyrepl)",
  ].join("\n");
}
