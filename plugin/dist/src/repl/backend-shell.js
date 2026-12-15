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
import { buildSentinelPrefix, buildSentinelSuffix, buildStateDumpScript, } from "../shell/bridge.mjs";
/**
 * RF-CONF-14: one-shot AF_UNIX client for the MCP broker, written in Python because every
 * host with a Python REPL already ships `python3` (no new dependency) and the process
 * startup (~6-10 ms measured) beats the bun CLI one-shot (~343 ms) by two orders of
 * magnitude. The program contains no single quote so it can be embedded with shellSingleQuote.
 */
const MCP_SOCKET_CLIENT_PY = [
    "import json,os,socket,sys",
    "sock,tok,tid,tdir,op=sys.argv[1:6]",
    "rest=sys.argv[6:]",
    "kind={\"servers\":\"mcp_servers\",\"tools\":\"mcp_tools\",\"call\":\"mcp_call\"}[op]",
    "f={\"id\":1,\"token\":tok,\"kind\":kind,\"turn\":{\"id\":tid,\"dir\":tdir}}",
    "if op==\"tools\": f[\"server\"]=rest[0]",
    "if op==\"call\":",
    "    f[\"server\"]=rest[0]; f[\"tool\"]=rest[1]",
    "    f[\"args\"]=json.loads(rest[2]) if len(rest)>2 and rest[2] else {}",
    "s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);s.settimeout(30);s.connect(sock)",
    "s.sendall((json.dumps(f)+chr(10)).encode())",
    "b=b\"\"",
    "while chr(10).encode() not in b:",
    "    c=s.recv(65536)",
    "    if not c: break",
    "    b+=c",
    "sys.stdout.write(b.split(chr(10).encode())[0].decode())",
].join("\n");
/** Quote arbitrary text as ONE bash word (single quotes, embedded quotes escaped). */
function shellSingleQuote(value) {
    return "'" + value.replace(/'/g, "'\\''") + "'";
}
export class ShellBackend {
    language = "shell";
    /** P-01 monotonic nonce MARK_<turn>_<bash_pid> — collision-proof by construction. */
    nextNonce(turn, pid) {
        return turn + "_" + pid;
    }
    async discover(opts = {}) {
        const overrideBin = opts.overrideBin ?? process.env.POLYREPL_SHELL_BIN ?? process.env.SHREPL_BASH;
        if (overrideBin) {
            const v = await this._probeVersion(overrideBin);
            return { bin: overrideBin, version: v, args: ["-i"] };
        }
        // RF-SH-002 priority: bash 5.1 > bash 5 > bash 4 > dash > sh > busybox sh.
        const candidates = ["bash5.1", "bash5", "bash4", "bash", "/usr/bin/bash", "/bin/bash", "dash", "sh"];
        for (const bin of candidates) {
            const v = await this._probeVersion(bin).catch(() => "");
            if (v && /(\d+)\.(\d+)/.test(v))
                return { bin, version: v, args: ["-i"] };
        }
        return { bin: "bash", version: "0", args: ["-i"] };
    }
    spawnArgs(_discovery, _ctx) { return ["-i"]; }
    preamble(opts = { projectRoot: "" }) {
        // The helpers bundle lives beside this module (src/shell/helpers under
        // tests, dist/shell/helpers in production). Callers may override.
        const helpersDir = opts.helpersDir ??
            path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "shell", "helpers");
        const parts = [];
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
    buildGlobalsChunk(opts) {
        // RF-NMCP-017: shell cannot continue a running script, so the native MCP
        // surface is a set of functions over the one-shot CLI (same JSON protocol
        // as the host-call channel). Functions persist for the whole session.
        const cli = path.resolve(path.dirname(opts.bridgePath), "..", "mcp", "cli.js");
        return [
            "# SHELL globals projectRoot=" + opts.projectRoot + " bridgePath=" + opts.bridgePath,
            "POLYREPL_MCP_CLI=" + JSON.stringify(cli),
            // RF-CONF-08c/RF-CONF-14: a failed call used to vanish (2>/dev/null -> empty string).
            // Every branch returns the SAME structured payload the in-process channel returns.
            // Preferred channel: the per-project Unix socket (RF-CONF-14) spoken by python3 — the
            // one interpreter every host with a Python REPL already has. Measured ~6-10 ms against
            // ~343 ms for the bun one-shot CLI. Absent socket/python3 -> CLI fallback, unchanged.
            "POLYREPL_MCP_PY=" + shellSingleQuote(MCP_SOCKET_CLIENT_PY),
            "mcp_servers() { __polyrepl_mcp_cli servers; }",
            "mcp_tools() { __polyrepl_mcp_cli tools \"$@\"; }",
            "mcp_call() { local __a=\"${3:-}\"; [ -z \"$__a\" ] && __a='{}'; __polyrepl_mcp_cli call \"$1\" \"$2\" \"$__a\"; }",
            "__polyrepl_mcp_cli() {",
            "  local __op=\"$1\"; shift",
            "  if [ -n \"${POLYREPL_MCP_SOCK:-}\" ] && [ \"${POLYREPL_MCP_SOCKET:-1}\" != \"0\" ] && command -v python3 >/dev/null 2>&1; then",
            "    local __sockout",
            "    __sockout=$(python3 -c \"$POLYREPL_MCP_PY\" \"$POLYREPL_MCP_SOCK\" \"${POLYREPL_MCP_SOCK_TOKEN:-}\" \"${POLYREPL_MCP_TURN_ID:-}\" \"${POLYREPL_MCP_TURN_DIR:-}\" \"$__op\" \"$@\" 2>/dev/null)",
            "    if [ -n \"$__sockout\" ]; then printf '%s\\n' \"$__sockout\"; return 0; fi",
            "  fi",
            "  if ! command -v bun >/dev/null 2>&1; then",
            "    printf '%s\\n' '{\"ok\":false,\"error\":\"bun not found on PATH\",\"error_class\":\"spawn\"}'; return 0",
            "  fi",
            "  local __out; __out=$(bun \"$POLYREPL_MCP_CLI\" \"$__op\" \"$@\" 2>/dev/null)",
            "  if [ -z \"$__out\" ]; then",
            "    printf '%s\\n' '{\"ok\":false,\"error\":\"mcp cli produced no output\",\"error_class\":\"spawn\"}'; return 0",
            "  fi",
            "  printf '%s\\n' \"$__out\"",
            "}",
        ].join("\n");
    }
    helpersLoadChunk(helpersSource) {
        return helpersSource;
    }
    buildTurnChunk(code, nonce) {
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
    buildHostCallTurnChunk(script, nonce) {
        return this.buildTurnChunk(script, nonce);
    }
    buildHostResumeChunk(result, nonce) {
        return "echo \"" + result.replace(/"/g, '\\"') + "\"  # POLYREPL:" + nonce;
    }
    snapshotFileName() {
        return "agent_state.sh";
    }
    restoreSnippet(snapshotPath, nonce) {
        return [
            "if [[ -s \"" + snapshotPath + "\" ]]; then source \"" + snapshotPath + "\" || echo POLYREPL:" + nonce + ":restore-failed; fi",
            // Always leave the associative array declared so the first turn's
            // AGENT_STATE lookup cannot fail with `unbound variable` under set -u.
            "declare -A AGENT_STATE 2>/dev/null || true",
            "echo POLYREPL:" + nonce + ":OK",
        ].join("\n");
    }
    dumpSnippet(snapshotPath, nonce) {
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
    catalogSnippet() { return ""; }
    envLine(info) {
        return "shell=bash=" + info.version + " bin=" + info.bin + " polyrepl=" + info.polyrepl;
    }
    async _probeVersion(bin) {
        return new Promise((resolve) => {
            let done = false;
            const finish = (v) => { if (!done) {
                done = true;
                resolve(v);
            } };
            try {
                const p = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
                let out = "";
                p.stdout.on("data", (d) => (out += String(d)));
                p.on("close", () => {
                    const first = (out.split("\n")[0] ?? "").trim();
                    if (first)
                        return finish(first);
                    // dash/sh do not implement `--version`; probe the interpreter itself.
                    try {
                        const q = spawn(bin, ["-c", "echo ${BASH_VERSION:-${DASH_VERSION:-0}}"], { stdio: ["ignore", "pipe", "ignore"] });
                        let out2 = "";
                        q.stdout.on("data", (d) => (out2 += String(d)));
                        q.on("close", () => finish((out2.split("\n")[0] ?? "").trim()));
                        q.on("error", () => finish(""));
                    }
                    catch {
                        finish("");
                    }
                });
                p.on("error", () => finish(""));
            }
            catch {
                finish("");
            }
        });
    }
}
