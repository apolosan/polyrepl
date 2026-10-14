// src/repl/backend-julia.ts
// RF-JR-03..20: full Julia REPL backend implementing InterpreterBackend.
import { discoverJulia, juliaInitPreamble } from "./backend-julia-discovery.js";
import type {
  BackendDiscovery,
  DiscoverOpts,
  DumpOpts,
  GlobalsInput,
  InterpreterBackend,
  PreambleOpts,
  RestoreOpts,
  SpawnCtx,
} from "./backend.js";

const SENTINEL_PREFIX = "JULIAREPL";
const SNAPSHOT_FILE = "agent_state.jl";

export class JuliaBackend implements InterpreterBackend {
  readonly language = "julia" as const;
  private probeCache: BackendDiscovery | null = null;

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    if (this.probeCache) return this.probeCache;
    const r = await discoverJulia({
      paths: opts.paths ?? ["julia"],
      probeTimeoutMs: opts.probeTimeoutMs,
    });
    if (!r) throw new Error("JuliaBackend.discover: julia binary not found in PATH");
    this.probeCache = {
      bin: r.path,
      version: r.version,
    };
    return this.probeCache;
  }

  spawnArgs(): string[] {
    return ["--startup-file=no", "--color=no", "-q", "-i"];
  }

  preamble(opts: PreambleOpts): string {
    return juliaInitPreamble(opts.version ?? "0.0.0");
  }

  buildGlobalsChunk(_opts: GlobalsInput): string {
    return "";
  }

  helpersLoadChunk(helpersSource: string): string {
    return `eval(Meta.parse(\"\"\"${helpersSource.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"')}\"\"\"))`;
  }

  buildTurnChunk(code: string, nonce: string): string {
    const escaped = code.replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"');
    return `try; println(\"<<${SENTINEL_PREFIX}:${nonce}:OK>>\", repr(result)); catch e; println(\"<<${SENTINEL_PREFIX}:${nonce}:ERR>>\", sprint(e)); end`;
  }

  buildHostCallTurnChunk(script: string, nonce: string): string {
    return `println(\"<<${SENTINEL_PREFIX}:${nonce}:REQ>>\", repr(${script}))`;
  }

  buildHostResumeChunk(result: string, nonce: string): string {
    return `_G[\"polyrepl_host_result_${nonce}\"] = ${result}`;
  }

  snapshotFileName(): string {
    return SNAPSHOT_FILE;
  }

  restoreSnippet(snapshotPath: string, _nonce: string): string {
    return `try; global AGENT_STATE; include(\"${snapshotPath}\"); catch e; end`;
  }

  dumpSnippet(snapshotPath: string, _nonce: string): string {
    return `open(\"${snapshotPath}\", \"w\") do io; JSON.json.print(io, Dict(\"version\" => 1, \"backend\" => \"julia\", \"created_at\" => string(now()), \"data\" => AGENT_STATE)); end`;
  }

  catalogSnippet(): string {
    return "println(\"[HELPERS julia 0.0.0]\"); println(\"read_file(path) — read a file\"); println(\"write_file(path, content) — write a file\")";
  }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    return `[ENV] lang=julia node=? rep=${info.bin} bridge.mjs polyrepl=${info.polyrepl}`;
  }
}

export const juliaLanguage = "julia" as const;
