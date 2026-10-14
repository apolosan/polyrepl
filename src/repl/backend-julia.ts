// src/repl/backend-julia.ts
// RF-JR-01..02 / RNF-JR-01: Julia backend — discovery + preamble fragment.
// Plan reference: docs/JULIAREPL_DEVELOPMENT_PLAN.html (Marco 1).
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";

export interface JuliaDiscovery {
  version: string;
  path: string;
}

export interface JuliaDiscoveryOptions {
  paths: string[];
  probeTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 2000;

/** RF-JR-01/02: discover the first available julia binary. */
export async function discoverJulia(opts: JuliaDiscoveryOptions): Promise<JuliaDiscovery | null> {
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

/** Match `julia version 1.10.0` (or any `version X.Y.Z` token after `julia`). */
export function parseVersion(banner: string): string | null {
  const m = banner.match(/(?:julia)\s+version\s+(\d+\.\d+(?:\.\d+)?(?:[^\s]*)?)/i);
  return m ? m[1]! : null;
}

/** RNF-JR-01: preamble fragment that seeds AGENT_STATE at the Julia REPL boot. */
export function juliaInitPreamble(version: string): string {
  return [
    "#=julia=" + version + "=",
    "AGENT_STATE = AGENT_STATE === nothing ? Dict{String,Any}() : AGENT_STATE",
    "function __polyrepl_dump(p::AbstractString)",
    "  open(p, \"w\") do io",
    "    JSON.json.print(io, Dict(\"version\" => 1, \"backend\" => \"julia\", \"created_at\" => string(now()), \"data\" => AGENT_STATE))",
    "  end",
    "  return length(AGENT_STATE)",
    "end",
  ].join("\n");
}
