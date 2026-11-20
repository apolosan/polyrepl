// src/repl/backend-julia.ts
//
// RF-SEAM-02 (PLAN_ASYNC_MODE §3.3): Julia joins the InterpreterBackend seam.
//
// `src/julia/bridge.jl` owns the nonce-framed protocol, the AGENT_STATE file and
// the helper library; the host never injects source. So this backend implements
// exactly the language FACTS the seam needs — discovery, spawn shape, the turn
// frame, the snapshot file name and the [ENV] line — and declares
// `ownsProtocol: true` instead of returning empty strings from the host-injected
// generators (§3.2 option B was rejected for precisely that reason).
//
// The dormant `backend-julia-discovery.ts` gains its production importer here:
// the executable probe (PATH walk + bounded `--version`) was written for this
// seam and had no consumer.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BackendDiscovery, DiscoverOpts, InterpreterBackend } from "./backend.js";
import { discoverJulia } from "./backend-julia-discovery.js";

/** `<root>/src/julia/bridge.jl` (or `dist/julia/bridge.jl` after the build). */
const BRIDGE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "..", "julia", "bridge.jl");
const PROJECT_PATH = dirname(BRIDGE_PATH);

export class JuliaBackend implements InterpreterBackend {
  readonly language = "julia" as const;
  readonly ownsProtocol = true as const;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    const override = opts.overrideBin?.trim();
    const fromEnv = process.env.POLYREPL_JULIA?.trim();
    const name = override && override !== "" ? override : fromEnv && fromEnv !== "" ? fromEnv : "julia";
    const found = await discoverJulia({
      paths: [name],
      ...(opts.probeTimeoutMs !== undefined ? { probeTimeoutMs: opts.probeTimeoutMs } : {}),
    });
    if (!found) {
      throw new Error(
        `julia interpreter not found (${name}); install Julia or set POLYREPL_JULIA=/path/to/julia`,
      );
    }
    return { bin: found.path, version: found.version };
  }

  spawnArgs(): string[] {
    // Byte-identical to the argv `JuliaReplSession.start()` has always used: the
    // project flag points at the bridge's own directory (its Project.toml).
    return [`--project=${PROJECT_PATH}`, "--startup-file=no", "--history-file=no", "--color=no", "-q", BRIDGE_PATH];
  }

  /**
   * One physical line: `<nonce> b64:<base64 utf8>`. Base64 is what keeps a
   * multi-line script on ONE line while a payload can never contain `>`.
   */
  buildTurnChunk(code: string, nonce: string): string {
    return `${nonce} b64:${Buffer.from(code, "utf8").toString("base64")}`;
  }

  /**
   * The bridge loads `helpers.jl` at boot. Injecting the source again would
   * redefine every helper (and warn); the host-side chunk is a report instead.
   */
  helpersLoadChunk(): string {
    return `# helpers already loaded by the bridge (ownsProtocol=true)`;
  }

  /** RF-93: the canonical cross-REPL map — the same file Lua/Python/SBCL use. */
  snapshotFileName(): string {
    return "agent_state.json";
  }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    return `julia=${info.version} rep=${info.bin} polyrepl=${info.polyrepl}`;
  }

  /** Diagnostics: the bridge this backend speaks to. */
  bridgePath(): string {
    return BRIDGE_PATH;
  }

  /** Diagnostics: is the bridge present in this install? */
  bridgePresent(): boolean {
    return existsSync(BRIDGE_PATH);
  }
}
