// RF-SH-001..005 + RF-SH-010 + RF-SH-028 — ShellBackend: 6th REPL in polyrepl.
// Pure-TypeScript adapter satisfying InterpreterBackend contract.
// Branch-by-Abstraction (RF-99): SHELL joins Lua/Python/JS/Julia/SBCL additively.
// Audit patches applied: P-01 monotonic nonce, P-11 verified seam, P-12 no prefix collision.
//
// NOTE (2026-10-15 convergence): the LIVE runtime for the shell backend is the
// persistent `ShellSession` in src/shell/bridge.mjs (used by src/tools/shellrepl.ts).
// This adapter remains the InterpreterBackend seam (discovery/spawnArgs/contract)
// and now COMPOSES the same sentinel/state helpers as the bridge instead of
// re-implementing their literals, so the two paths cannot drift.
//
// RF-XLANG-02 boundary: the canonical cross-REPL JSON bridge (SHREPL <-> Lua/
// Python/JS/Julia/SBCL) lives in `ShellSession` because reading/writing
// agent_state.json requires a JSON codec, and this pure-bash seam has none.
// `shellreplTool` always runs through ShellSession, so the live path is bridged.
import { spawn } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSentinelPrefix,
  buildSentinelSuffix,
  buildStateDumpScript,
} from "../shell/bridge.mjs";
import type {
  BackendDiscovery,
  GlobalsInput,
  PreambleOpts,
  DiscoverOpts,
  InterpreterBackend,
} from "./backend.js";

export class ShellBackend implements InterpreterBackend {
  readonly language = "shell" as const;

  /** P-01 monotonic nonce MARK_<turn>_<bash_pid> — collision-proof by construction. */
  nextNonce(turn: number, pid: number): string {
    return turn + "_" + pid;
  }

  async discover(opts: DiscoverOpts = {}): Promise<BackendDiscovery> {
    const overrideBin = opts.overrideBin ?? process.env.POLYREPL_SHELL_BIN ?? process.env.SHREPL_BASH;
    if (overrideBin) {
      const v = await this._probeVersion(overrideBin);
      return { bin: overrideBin, version: v, args: ["-i"] };
    }
    // RF-SH-002 priority: bash 5.1 > bash 5 > bash 4 > dash > sh > busybox sh.
    const candidates = ["bash5.1", "bash5", "bash4", "bash", "/usr/bin/bash", "/bin/bash", "dash", "sh"];
    for (const bin of candidates) {
      const v = await this._probeVersion(bin).catch(() => "");
      if (v && /(\d+)\.(\d+)/.test(v)) return { bin, version: v, args: ["-i"] };
    }
    return { bin: "bash", version: "0", args: ["-i"] };
  }

  spawnArgs(_discovery?: BackendDiscovery, _ctx?: unknown): string[] { return ["-i"]; }

  preamble(opts: PreambleOpts = { projectRoot: "" }): string {
    // The helpers bundle lives beside this module (src/shell/helpers under
    // tests, dist/shell/helpers in production). Callers may override.
    const helpersDir =
      opts.helpersDir ??
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "shell", "helpers");
    const parts: string[] = [];
    parts.push("# polyrepl SHELL preamble RF-SH-010 generated");
    parts.push("set -o noclobber 2>/dev/null || true");
    parts.push("declare -A AGENT_STATE");
    parts.push("POLYREPL_DUMP() {");
    parts.push("  local p=\"$1\"");
    parts.push("  declare -p AGENT_STATE > \"$p\" 2>/dev/null || echo 'AGENT_STATE=()' > \"$p\"");
    parts.push("  echo POLYREPL_RET ${POLYREPL_NONCE:-x} OK");
    parts.push("}");
    parts.push("POLYREPL_RESTORE() {");
    parts.push("  local p=\"$1\" n=\"$2\"");
    parts.push("  if [[ -s \"$p\" ]]; then source \"$p\" || echo POLYREPL:$n:restore-failed; fi");
    parts.push("  echo POLYREPL:$n:OK");
    parts.push("}");
    // RF-SH-006: export the pack directory so `helpers.catalog/list/search/help`
    // can introspect the loaded packs at runtime.
    parts.push("POLYREPL_HELPERS_DIR=" + JSON.stringify(helpersDir));
    parts.push("if [[ -d \"" + helpersDir + "\" ]]; then for f in \"" + helpersDir + "\"/*.sh; do [[ -r \"$f\" ]] && source \"$f\"; done; fi");
    return parts.join("\n");
  }

  buildGlobalsChunk(opts: GlobalsInput): string {
    // RF-NMCP-017: shell cannot continue a running script, so the native MCP
    // surface is a set of functions over the one-shot CLI (same JSON protocol
    // as the host-call channel). Functions persist for the whole session.
    const cli = path.resolve(path.dirname(opts.bridgePath), "..", "mcp", "cli.js");
    return [
      "# SHELL globals projectRoot=" + opts.projectRoot + " bridgePath=" + opts.bridgePath,
      "POLYREPL_MCP_CLI=" + JSON.stringify(cli),
      // RF-CONF-08c: a failed call used to vanish (2>/dev/null -> empty string). Every
      // branch now returns the SAME structured payload the in-process channel returns.
      "mcp_servers() { __polyrepl_mcp_cli servers \"$@\"; }",
      "mcp_tools() { __polyrepl_mcp_cli tools \"$@\"; }",
      "mcp_call() { local __a=\"${3}\"; [ -z \"$__a\" ] && __a='{}'; __polyrepl_mcp_cli call \"$1\" \"$2\" \"$__a\"; }",
      "__polyrepl_mcp_cli() {",
      "  if ! command -v bun >/dev/null 2>&1; then",
      "    printf '%s\\n' '{\"ok\":false,\"error\":\"bun not found on PATH\",\"error_class\":\"spawn\"}'; return 0",
      "  fi",
      "  local __out; __out=$(bun \"$POLYREPL_MCP_CLI\" \"$@\" 2>/dev/null)",
      "  if [ -z \"$__out\" ]; then",
      "    printf '%s\\n' '{\"ok\":false,\"error\":\"mcp cli produced no output\",\"error_class\":\"spawn\"}'; return 0",
      "  fi",
      "  printf '%s\\n' \"$__out\"",
      "}",
    ].join("\n");
  }

  helpersLoadChunk(helpersSource: string): string {
    return helpersSource;
  }

  buildTurnChunk(code: string, nonce: string): string {
    // Compose the SAME sentinel builders the bridge uses (single source of
    // truth). The markers end with a real newline; `%n` (bash printf's
    // assign-to-variable directive) prints NOTHING and left the bridge without
    // a parseable frame. Audit P-11 verified the shell protocol on 2026-10-15.
    return [
      buildSentinelPrefix(nonce),
      "POLYREPL_NONCE=" + nonce,
      code,
      "__polyrepl_rc=$?",
      buildSentinelSuffix(nonce),
    ].join("\n");
  }

  buildHostCallTurnChunk(script: string, nonce: string): string {
    return this.buildTurnChunk(script, nonce);
  }

  buildHostResumeChunk(result: string, nonce: string): string {
    return "echo \"" + result.replace(/"/g, '\\"') + "\"  # POLYREPL:" + nonce;
  }

  snapshotFileName(): string {
    return "agent_state.sh";
  }

  restoreSnippet(snapshotPath: string, nonce: string): string {
    return [
      "if [[ -s \"" + snapshotPath + "\" ]]; then source \"" + snapshotPath + "\" || echo POLYREPL:" + nonce + ":restore-failed; fi",
      // Always leave the associative array declared so the first turn's
      // AGENT_STATE lookup cannot fail with `unbound variable` under set -u.
      "declare -A AGENT_STATE 2>/dev/null || true",
      "echo POLYREPL:" + nonce + ":OK",
    ].join("\n");
  }

  dumpSnippet(snapshotPath: string, nonce: string): string {
    // Same atomic snapshot script the persistent session uses (flock included),
    // followed by the legacy <<POLYREPL_RET>> envelope for the InterpreterBackend
    // contract. The live shell runtime reports keys via POLYREPL_KEY records.
    return [
      buildStateDumpScript(snapshotPath),
      "echo POLYREPL:" + nonce + ":OK",
      "<<POLYREPL_RET>>",
      "AGENT_STATE_KEYS=$(declare -p AGENT_STATE 2>/dev/null | wc -l)",
    ].join("\n");
  }

  catalogSnippet(): string { return ""; }

  envLine(info: { version: string; bin: string; polyrepl: string }): string {
    return "shell=bash=" + info.version + " bin=" + info.bin + " polyrepl=" + info.polyrepl;
  }

  private async _probeVersion(bin: string): Promise<string> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v: string): void => { if (!done) { done = true; resolve(v); } };
      try {
        const p = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
        let out = "";
        p.stdout.on("data", (d) => (out += String(d)));
        p.on("close", () => {
          const first = (out.split("\n")[0] ?? "").trim();
          if (first) return finish(first);
          // dash/sh do not implement `--version`; probe the interpreter itself.
          try {
            const q = spawn(bin, ["-c", "echo ${BASH_VERSION:-${DASH_VERSION:-0}}"], { stdio: ["ignore", "pipe", "ignore"] });
            let out2 = "";
            q.stdout.on("data", (d) => (out2 += String(d)));
            q.on("close", () => finish((out2.split("\n")[0] ?? "").trim()));
            q.on("error", () => finish(""));
          } catch { finish(""); }
        });
        p.on("error", () => finish(""));
      } catch { finish(""); }
    });
  }
}
