// SHREPL bridge — Node ESM driver (RF-SH-006/007/008/022/029/030 + RF-XLANG-02 + audit P-01..P-06).
// Pure functions exported for unit testing; spawnShellSync() spawns real bash.
// No npm deps. AGENTS.md Restriction 13 (en-US authored artifacts).
import { spawn, spawnSync } from "node:child_process";
import { openSync, closeSync, fsyncSync, writeSync, writeFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, mkdirSync, rmdirSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ---------- Audit P-02: env strip (RF-SH-029) ----------
export const SAFE_ENV_KEYS = ["PATH", "HOME", "LANG", "TERM", "EDITOR", "PWD", "SHLVL", "_", "POLYREPL_MCP"];
export const SECRET_REGEX = /(?:TOKEN|KEY|PASSWORD|SECRET|PRIVATE|CREDENTIAL|APIKEY|ACCESS)/i;

/**
 * Returns a sanitized env: keeps ONLY the SAFE_ENV_KEYS whitelist.
 * Drops any key matching SECRET_REGEX regardless of casing (defense in depth).
 * RF-SH-029 + audit F-02 + Patch P-02.
 */
export function buildSanitizedEnv(input) {
  const out = {};
  if (!input) return out;
  for (const [k, v] of Object.entries(input)) {
    if (typeof k !== "string") continue;
    if (!SAFE_ENV_KEYS.includes(k)) continue;
    if (SECRET_REGEX.test(k)) continue;
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

// ---------- Safety gate (RF-SH-020/021 + audit P-07) ----------
/**
 * Destructive-command patterns. Pattern matching is a FIRST line of defense
 * (audit P-07: indirect vectors such as find -delete, python shutil.rmtree and
 * awk system() are covered) but it is deliberately conservative: recursive rm
 * and raw-device writes always require an explicit per-turn confirmation.
 */
const RISK_PATTERNS = [
  { re: /\brm\s+(?:--?[a-zA-Z-]+\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\b/, label: "recursive rm" },
  { re: /\brm\b[^\n]*\s--recursive\b/, label: "recursive rm (long option)" },
  { re: /\bdd\b[^\n]*\bof=\s*\/dev\//, label: "dd to raw device" },
  { re: /\bmkfs(?:\.[a-z0-9]+)?\b/, label: "mkfs" },
  { re: /:\s*\(\s*\)\s*\{[^}]*\|[^}]*&[^}]*\}\s*;\s*:/, label: "fork bomb" },
  { re: /\bchmod\s+(?:-[a-zA-Z]+\s+)*[0-7]*7[0-7]*7\s+\/(?:\s|$)/, label: "chmod 777 /" },
  { re: /\bfind\s+(?:\/|~|\$HOME|\.\.?)\s[^\n]*-delete\b/, label: "find -delete on sensitive root" },
  { re: /\bshutil\.rmtree\s*\(\s*['"]\/(?:['"]|\s*,)/, label: "python shutil.rmtree(\"/\")" },
  { re: /\bsystem\s*\(\s*['"][^'"]*\brm\s+--?[a-zA-Z]*[rR]/, label: "awk/python system() with rm -r" },
  { re: />\s*\/dev\/(?:sd|nvme|hd|vd)[a-z0-9]/, label: "redirect to raw block device" },
];

/**
 * Classify a shell snippet: { risky, reasons }. Pure function (RF-SH-020/021).
 * Non-recursive single-file removals (`rm -f /tmp/foo`) are allowed by design.
 */
export function classifyShellRisk(code) {
  const text = String(code == null ? "" : code);
  const reasons = [];
  for (const p of RISK_PATTERNS) {
    if (p.re.test(text)) reasons.push(p.label);
  }
  return { risky: reasons.length > 0, reasons };
}

/** Explicit per-turn confirmation accepted by the safety gate (RF-SH-020). */
export function shellUnsafeConfirmed(env) {
  const e = env || process.env || {};
  return e.__polyrepl_unsafe_confirm__ === "1" || e.POLYREPL_UNSAFE_CONFIRM === "1" || e.__polyrepl_unsafe_confirm__ === true;
}

// ---------- RF-SH-026: shell failure classification (JEV DEGRADED signal) ----------
const SHELL_FAILURE_PATTERNS = [
  // RF-SH-026: command not found — bash prints this in the active locale (en-US:
  // "command not found", pt-BR: "comando não encontrado") so we accept either.
  { re: /(?:^|\n)[^\n]*?([^\s:]+): (?:command not found|comando n[ãa]o encontrado)\b/m, label: "command not found" },
  // filesystem/path failure: en-US "No such file or directory" / "Permission denied";
  // pt-BR "Arquivo ou diretório não encontrado" / "Permissão negada".
  { re: /(?:^|\n)[^\n]*?: (?:No such file or directory|Permission denied|Arquivo ou diretório n[ãa]o encontrado|Permiss[ãa]o negada)\b/m, label: "filesystem/path failure" },
  // syntax error: en-US "syntax error near unexpected token"; pt-BR "erro de sintaxe próximo".
  { re: /(?:^|\n)[^\n]*(?:syntax error near unexpected token|erro de sintaxe pr[óo]ximo)/m, label: "syntax error" },
];

/**
 * RF-SH-026: map a shell turn's output to the JEV DEGRADED classification.
 * Returns { degraded, reason?, exitCode }. Pure and tolerant: an empty/benign
 * output is never degraded. The reason is prefixed with DEGRADED so the
 * learner/reflection prompt and the journal carry the classification clearly.
 */
export function classifyShellFailure(output, exitCode) {
  const text = String(output == null ? "" : output);
  for (const p of SHELL_FAILURE_PATTERNS) {
    const m = p.re.exec(text);
    if (m) {
      const detail = m[1] ? " (" + m[1] + ")" : "";
      return { degraded: true, reason: "DEGRADED: " + p.label + detail, exitCode: Number(exitCode) || 0 };
    }
  }
  return { degraded: false, exitCode: Number(exitCode) || 0 };
}

// ---------- Audit P-01: monotonic nonce sentinel protocol (RF-SH-007/008) ----------
/** Build the START sentinel wrapper for a given nonce. */
export function buildSentinelPrefix(nonce) {
  return "printf 'POLYREPL_MARK_" + nonce + "_START\\n'";
}
/** Build the END sentinel + AGENT_STATE persistence wrapper. */
export function buildSentinelSuffix(nonce) {
  return [
    "declare -p AGENT_STATE > .agent_state.sh 2>/dev/null || true",
    "printf 'POLYREPL_MARK_" + nonce + "_END\\n'",
    "declare -p AGENT_STATE > .agent_state.sh 2>/dev/null || true",
  ].join("\n");
}
/** Compose the full payload wrapped between start and end sentinels. */
export function buildTurnPayload(code, nonce) {
  const trimmed = (code || "true").toString();
  return [
    buildSentinelPrefix(nonce),
    "POLYREPL_NONCE=" + nonce,
    trimmed,
    buildSentinelSuffix(nonce),
  ].join("\n");
}

/**
 * Parse captured stdout: finds the inner content between the unique start/end
 * sentinel pair for `nonce`. Throws on missing markers (defensive parse error).
 * Audit F-01: fuzz-immune against nested prior-sentinel output via last-match
 * before the end sentinel search.
 */
export function parseBridgeOutput(stdout, nonce) {
  if (typeof stdout !== "string") {
    throw new Error("parseBridgeOutput: stdout is not a string (got " + typeof stdout + ")");
  }
  const startTag = "POLYREPL_MARK_" + nonce + "_START";
  const endTag = "POLYREPL_MARK_" + nonce + "_END";
  const firstStart = stdout.indexOf(startTag);
  if (firstStart < 0) {
    throw new Error("parseBridgeOutput: missing start sentinel for nonce=" + nonce);
  }
  const endIdx = stdout.indexOf(endTag, firstStart);
  if (endIdx < 0) {
    throw new Error("parseBridgeOutput: missing end sentinel for nonce=" + nonce);
  }
  const after = stdout.indexOf("\n", firstStart);
  const bodyStart = after < 0 ? firstStart + startTag.length : after + 1;
  let body = stdout.slice(bodyStart, endIdx);
  // Audit F-01 / P-01: a prior turn's nested sentinel pair may be embedded in
  // the user code's stdout. Iteratively strip nested same-shape pairs
  // (\nMARK_X_START\\n...\\nMARK_X_END\\n) so the calling code receives
  // only the structural payload, not the markers of unrelated turns.
  let prev = "";
  while (prev !== body) {
    prev = body;
    // Audit F-01/P-01 + session-recovery patch (2026-10-15): the alternation
    // below accepts BOTH the degenerate nested pair (START immediately followed
    // by END, no payload) and the non-degenerate one. The whole pair is dropped
    // so the caller sees only its own structural payload.
    body = body.replace(
      /POLYREPL_MARK_[A-Za-z0-9_-]+_START(?:\n+|[\s\S]+?\n)POLYREPL_MARK_[A-Za-z0-9_-]+_END/g,
      () => "",
    );
  }
  return body.replace(/^[\s\n]+|[\s\n]+$/g, "");
}

// ---------- Audit P-03: atomic lock (RF-SH-030) ----------
/** A lock older than this is considered stale and may be reclaimed (audit F-03). */
export const SHELL_LOCK_STALE_MS = 60_000;
/** fd -> lockPath so release() can unlink the sidecar it created. */
const _lockPaths = new Map();

/** True when the lock file exists but its mtime is older than the stale window. */
function _isStaleLock(lockPath) {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > SHELL_LOCK_STALE_MS;
  } catch {
    return false;
  }
}

/** Exclusive-create the lock file, reclaiming a stale lock once. */
function _openExclusive(lockPath) {
  if (_isStaleLock(lockPath)) {
    try { unlinkSync(lockPath); } catch { /* race: another waiter reclaimed it */ }
  }
  return openSync(lockPath, "wx");
}

/** Register the fd -> path association + write the owner pid into the lock. */
function _registerLock(fd, lockPath) {
  try {
    writeSync(fd, String(process.pid) + "\n" + new Date().toISOString() + "\n");
    fsyncSync(fd);
  } catch { /* best-effort diagnostics */ }
  _lockPaths.set(fd, lockPath);
  return fd;
}

/**
 * Acquire an exclusive lock via openSync(O_EXCL): atomic across processes and
 * reclaimable when stale. Throws ELOCKED when a live lock exists.
 * Audit P-03 / RF-SH-030.
 */
export function shellFlockAcquire(lockPath) {
  const fd = _openExclusive(lockPath);
  return _registerLock(fd, lockPath);
}

/**
 * Async variant with bounded waiting: retries every 10 ms until the lock is
 * acquired or `timeoutMs` elapses. Rejects on timeout (audit F-03: two
 * concurrent turns must serialize rather than corrupt the rcfile).
 */
shellFlockAcquire.asyncWithTimeout = async function asyncWithTimeout(lockPath, timeoutMs = 1000) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    try {
      const fd = _openExclusive(lockPath);
      return _registerLock(fd, lockPath);
    } catch (err) {
      if (err && err.code !== "EEXIST") throw err;
      if (Date.now() >= deadline) {
        throw new Error("shellFlockAcquire: timeout after " + timeoutMs + "ms waiting for " + lockPath);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
};

/** Release a flock descriptor + unlink the sidecar. Idempotent. */
export function shellFlockRelease(fd) {
  if (fd == null || fd < 0) return;
  const lockPath = _lockPaths.get(fd);
  try { closeSync(fd); } catch { /* idempotent */ }
  _lockPaths.delete(fd);
  if (lockPath) {
    try { unlinkSync(lockPath); } catch { /* already gone */ }
  }
}

/** Append a chunk to the rcfile atomically (read + write tmp + rename). */
export function shellStateAppend(statePath, chunk, _fd) {
  const tmpPath = statePath + "." + process.pid + ".tmp";
  let prev = "";
  try { prev = readFileSync(statePath, "utf8"); } catch { /* absent = empty */ }
  writeFileSync(tmpPath, prev + String(chunk));
  renameSync(tmpPath, statePath);
}
/** Atomic rename of a temp file to the snapshot path (RFC-739A / Linux renameat2). */
export function shellStateCommit(tmpPath, finalPath) {
  renameSync(tmpPath, finalPath);
}

// ---------- Audit P-05: orphan pid tracking ----------
let _lastPid = 0;
/** Returns the live pid of the last bash subprocess spawned by the bridge. */
export function lastSpawnedPid() {
  return _lastPid;
}
/** Internal: register the pid of a freshly spawned bash subprocess. */
function _registerPid(pid) { _lastPid = pid; }

// ---------- Real bash subprocess (integration test seam + production runtime) ----------
// ---------- RF-XLANG-02: canonical cross-REPL AGENT_STATE JSON bridge ----------
// The Lua/Python/JS/Julia/SBCL runtimes exchange AGENT_STATE through the raw
// UTF-8 JSON map at `.agent/snapshots/agent_state.json` (RF-95/RF-200). Before
// this bridge, SHREPL only persisted its native `agent_state.sh`, so a key set
// in the shell was invisible to every other backend and vice versa. These
// helpers implement the SAME protocol (existence-guarded injection, merge with
// the latest map under the sibling `.lock` directory, atomic temp+rename) using
// the Node driver, which is where the shell runtime already lives.

/** Canonical shared map filename (same literal every backend uses). */
export const SHARED_STATE_FILENAME = "agent_state.json";
/** A lock older than this is considered stale and may be reclaimed. */
export const SHARED_STATE_LOCK_STALE_MS = 120_000;
/** Default bounded wait for a concurrent writer's lock. */
export const SHARED_STATE_LOCK_TIMEOUT_MS = 15_000;

/** Derive `<dir>/agent_state.json` from the native `<dir>/agent_state.sh` path. */
export function sharedStateJsonPath(statePath) {
  if (!statePath) return null;
  return join(dirname(String(statePath)), SHARED_STATE_FILENAME);
}

/** Single-quote a string for safe use as bash DATA (never executed). */
export function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/**
 * Convert a JSON value to the string a bash associative array stores:
 * strings stay verbatim, everything else is compact JSON. Bash cannot hold a
 * NUL byte, so NULs are dropped instead of truncating the value.
 */
export function jsonValueToShellString(value) {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value.replace(/\u0000/g, "");
  const encoded = JSON.stringify(value);
  return encoded === undefined ? undefined : encoded;
}

/**
 * Convert a bash string to a JSON value: structured/scalar JSON text is
 * promoted; anything else (plain text, quoted text, `01234`, `-x`) stays a
 * literal string so no shell text is ever silently reinterpreted.
 */
export function shellStringToJsonValue(text) {
  const raw = String(text);
  const trimmed = raw.trim();
  if (trimmed.length === 0) return raw;
  const first = trimmed.charAt(0);
  const structured = first === "{" || first === "[" || first === "-" ||
    (first >= "0" && first <= "9") || trimmed === "true" || trimmed === "false" || trimmed === "null";
  if (!structured) return raw;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === "string" ? raw : parsed;
  } catch {
    return raw;
  }
}

/** Decode the NUL-separated `<key>\0<value>\0` bytes produced by buildStateKvCall. */
export function decodeStateKvBuffer(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), "utf8");
  const fields = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      fields.push(buf.subarray(start, i).toString("utf8"));
      start = i + 1;
    }
  }
  // A trailing field without its NUL terminator is still a complete value.
  if (start < buf.length) fields.push(buf.subarray(start).toString("utf8"));
  const out = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]] = fields[i + 1];
  return out;
}

/** Map every shell string to its JSON value (promotion rule). */
export function agentStateKvToJson(rows) {
  const out = {};
  for (const key of Object.keys(rows || {})) out[key] = shellStringToJsonValue(rows[key]);
  return out;
}

/**
 * Read the shared map. Accepts the raw map, the legacy typed envelope
 * (`{version,backend,created_at,data}`) and the `AGENT_STATE=` prefix.
 * A missing/corrupt/non-object file degrades to {} (RNF-24 fail-safe).
 */
export function readSharedState(jsonPath) {
  if (!jsonPath || !existsSync(jsonPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(jsonPath, "utf8").replace(/^AGENT_STATE=/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    if (
      parsed.version === 1 &&
      typeof parsed.backend === "string" &&
      typeof parsed.created_at === "string" &&
      parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
    ) {
      return parsed.data;
    }
    return parsed;
  } catch {
    return {};
  }
}

/** Synchronous bounded sleep used by the lock retry loop (Node has no sync sleep). */
function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const until = Date.now() + ms;
    while (Date.now() < until) { /* busy fallback */ }
  }
}

/**
 * Merge `values` (own keys win) into the shared map under the sibling
 * `.lock` directory and replace the file atomically. Keys listed in
 * `opts.removed` are deleted AFTER the merge (RF-XLANG-04 delete
 * propagation). Corrupt files are recovered. Returns true on success;
 * throws on lock timeout/IO failure.
 */
export function mergeSharedStateJson(jsonPath, values, opts) {
  if (!jsonPath) return false;
  mkdirSync(dirname(jsonPath), { recursive: true, mode: 0o700 });
  const lockPath = jsonPath + ".lock";
  const timeoutMs = (opts && opts.timeoutMs) || SHARED_STATE_LOCK_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let locked = false;
  while (!locked) {
    try {
      mkdirSync(lockPath, { mode: 0o700 });
      locked = true;
    } catch (err) {
      if (!err || err.code !== "EEXIST") throw err;
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > SHARED_STATE_LOCK_STALE_MS) {
          rmdirSync(lockPath);
          continue;
        }
      } catch { /* lock vanished or is not a directory: retry */ }
      if (Date.now() >= deadline) {
        throw new Error("timed out waiting for AGENT_STATE lock: " + lockPath);
      }
      sleepSync(25);
    }
  }
  try {
    const latest = readSharedState(jsonPath);
    const merged = Object.assign({}, latest, values);
    // RF-XLANG-04: explicit removals win over the merge (a key cannot be both
    // present in `values` and listed in `removed` by construction).
    if (opts && Array.isArray(opts.removed)) {
      for (const key of opts.removed) delete merged[key];
    }
    const tmpPath = jsonPath + "." + process.pid + "." + Math.random().toString(16).slice(2) + ".tmp";
    writeFileSync(tmpPath, JSON.stringify(merged, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    renameSync(tmpPath, jsonPath);
    try { chmodSync(jsonPath, 0o600); } catch { /* best-effort hardening */ }
    return true;
  } finally {
    try { rmdirSync(lockPath); } catch { /* already reclaimed */ }
  }
}

/**
 * Build the existence-guarded assignment lines that make shared keys visible
 * to the shell WITHOUT clobbering the session's own state. Keys and values are
 * single-quoted data; a hostile value cannot execute.
 */
export function buildSharedStateInjections(sharedState, opts) {
  const varName = (opts && opts.tempVar) || "__polyrepl_shared_key";
  const lines = [];
  for (const key of Object.keys(sharedState || {})) {
    const value = jsonValueToShellString(sharedState[key]);
    if (value === undefined) continue;
    const guard = "${AGENT_STATE[$" + varName + "]+x}";
    const assign = "AGENT_STATE[$" + varName + "]=" + shellQuote(value);
    lines.push(
      varName + "=" + shellQuote(key) +
      (opts && opts.overwrite ? "; " + assign : "; if [[ -z \"" + guard + "\" ]]; then " + assign + "; fi"),
    );
  }
  if (lines.length > 0) lines.push("unset " + varName + " 2>/dev/null || true");
  return lines;
}

/**
 * Bash statement that dumps AGENT_STATE as NUL-separated raw key/value bytes
 * into `kvPath` (atomic temp+rename). No escaping is involved, so multiline and
 * quote-heavy values round-trip byte-exactly.
 */
export function buildStateKvCall(kvPath) {
  const quoted = shellQuote(kvPath);
  const variable = "__polyrepl_kv_path";
  return (
    variable + "=" + quoted + "; { for __k in \"${!AGENT_STATE[@]}\"; do printf '%s\\0%s\\0' \"$__k\" \"${AGENT_STATE[$__k]}\"; done; } > \"$" +
    variable + ".tmp\" 2>/dev/null && mv -f \"$" + variable + ".tmp\" \"$" + variable + "\" 2>/dev/null && chmod 600 \"$" + variable + "\" 2>/dev/null || true; unset " + variable + " 2>/dev/null || true"
  );
}

/**
 * One-line bash script that snapshots the session state atomically, under a
 * real flock when util-linux `flock` is available (audit P-03):
 *   AGENT_STATE + shopt options + set -o options + functions + aliases + cwd.
 * `pathExpr` is a shell expression that expands to the snapshot path
 * (a quoted literal for the one-shot path, `$__p` inside the session
 * function). Never fails the turn: every step is best-effort.
 */
export function buildStateDumpScript(pathExpr) {
  const dump =
    "{ declare -p AGENT_STATE 2>/dev/null || true;" +
    " shopt -p 2>/dev/null || true;" +
    " set +o 2>/dev/null || true;" +
    " printf 'cd %q 2>/dev/null || true\\n' \"$PWD\"; " +
    " alias -p 2>/dev/null || true;" +
    " declare -f 2>/dev/null || true;" +
    " printf 'cd %q 2>/dev/null || true\\n' \"$PWD\"; }" +
    " > \"" + pathExpr + ".tmp\" 2>/dev/null" +
    " && mv -f \"" + pathExpr + ".tmp\" \"" + pathExpr + "\" 2>/dev/null || true";
  return [
    "__polyrepl_lock_fd=''",
    "if command -v flock >/dev/null 2>&1; then exec {__polyrepl_lock_fd}>\"" + pathExpr + ".lock\" 2>/dev/null && flock -w 5 \"$__polyrepl_lock_fd\" 2>/dev/null || true; fi",
    dump,
    'if [ -n "$__polyrepl_lock_fd" ]; then eval "exec ${__polyrepl_lock_fd}>&-" 2>/dev/null || true; fi',
  ].join("; ");
}

/**
 * Compose the one-shot script executed by `bash -i -c`: run the user code, then
 * persist AGENT_STATE + shopt/set options + functions/aliases (audit P-08) and
 * propagate the user code exit status. The previous snapshot is restored by the
 * `--rcfile` passed at spawn time (see spawnShellSync) — sourcing it again here
 * would be redundant.
 */
function buildOneShotScript(code, statePath) {
  const body = String(code == null || code === "" ? "true" : code);
  const persist = statePath ? buildStateDumpScript(statePath) : "true";
  return [
    // AGENT_STATE is associative in every SHREPL surface; declare it before
    // the snapshot restore so a fresh one-shot session cannot silently create
    // an INDEXED array from `AGENT_STATE[key]=value`.
    "declare -A AGENT_STATE 2>/dev/null || true",
    body,
    "__polyrepl_rc=$?",
    persist,
    "exit $__polyrepl_rc",
  ].join("\n");
}

/**
 * Synchronously spawn bash -i with sanitized env. Used by both the integration
 * test battery (RF-SH-006) and the host bridge at runtime. When `statePath` (or
 * `stateDir`) is provided, the previous snapshot is restored through --rcfile
 * and the updated AGENT_STATE + shopt options are persisted after the turn.
 */
export function spawnShellSync(code, opts) {
  opts = opts || {};
  const baseEnv = Object.fromEntries(
    Object.entries(process.env || {}).filter(([k]) => typeof k === "string" && !SECRET_REGEX.test(k)),
  );
  // Defense in depth: even when caller passes additional secrets via opts,
  // buildSanitizedEnv strips anything matching SECRET_REGEX (audit P-02).
  const statePath = opts.statePath || (opts.stateDir ? join(opts.stateDir, ".agent_state.sh") : null);
  // BASH_ENV sources statePath in non-interactive bash; this avoids both
  // .bash_profile and .bashrc (so SDKMAN/conda init doesn't add 1+s) while
  // still restoring AGENT_STATE/shopt/aliases/cwd across turns.
  const env = buildSanitizedEnv({
    ...baseEnv,
    ...((opts && opts.env) || {}),
    ...((opts && opts.extraEnv) || {}),
    ...((opts && opts.secrets) || {}),
  });
  if (statePath && existsSync(statePath)) env.BASH_ENV = statePath;
  const args = ["--noprofile", "--norc"];
  args.push("-c", buildOneShotScript(code, statePath));
  const r = spawnSync("bash", args, {
    env,
    encoding: "utf8",
    timeout: (opts && opts.timeoutMs) || 10000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.pid) _registerPid(r.pid);
  return { stdout: r.stdout || "", stderr: r.stderr || "", exitCode: r.status == null ? -1 : r.status, pid: r.pid || 0 };
}

/**
 * Async variant: returns a Promise wrapping spawn. Same env sanitization.
 * Audit P-05 best-effort: host-side `process.on('exit')` hook can call this
 * with the tracked pid to SIGTERM orphan bash subprocesses if node dies.
 */
export async function spawnShellAsync(code, opts) {
  return new Promise((resolve) => {
    const r = spawnShellSync(code, opts);
    resolve(r);
  });
}

// ---------- Long-lived session (RF-SH-011..019 + RF-SH-032) ----------
/**
 * Persistent `bash` session driven over stdin/stdout. Unlike the one-shot
 * spawnShellSync, the child stays alive across turns, so plain variables,
 * functions, aliases and cwd persist naturally (RF-SH-011..014) while
 * AGENT_STATE + shopt options are snapshotted to `statePath` after every turn
 * and restored on respawn (RF-SH-010, audit P-08). Non-interactive bash avoids
 * readline prompt/echo noise; `expand_aliases` restores interactive alias
 * semantics (RF-SH-013). Timeout/abort signal the whole process group
 * (RF-SH-018, audit P-05).
 */
export class ShellSession {
  constructor(opts = {}) {
    this.bin = opts.bin || "bash";
    this.cwd = opts.cwd || process.cwd();
    this.statePath = opts.statePath || null;
    // RF-XLANG-02: canonical shared map. Default: sibling agent_state.json;
    // an explicit null disables the cross-REPL bridge for this session.
    this.stateJsonPath = opts.stateJsonPath === undefined
      ? sharedStateJsonPath(this.statePath)
      : opts.stateJsonPath;
    // RF-XLANG-04: bounded wait for the canonical-map lock (the stream handler
    // is synchronous, so the wait is deliberately shorter than the 15 s default).
    this.sharedStateLockTimeoutMs = Number(opts.sharedStateLockTimeoutMs) > 0
      ? Number(opts.sharedStateLockTimeoutMs)
      : 2000;
    // Keys known to exist in the live shell (from the last KV dump). They are
    // NOT re-injected, so a large shared map is not re-sent every turn.
    this.knownShellKeys = new Set();
    this.lastSyncedValues = new Map();
    this.helpersDirs = Array.isArray(opts.helpersDirs) ? opts.helpersDirs.slice() : [];
    // RF-NMCP-020: the host-side turn budget (id + ledger dir) is injected into
    // every turn so the out-of-process `mcp_call` CLI can enforce the single
    // MCP execution. Absent provider = legacy unlimited behaviour.
    this.mcpTurnProvider = typeof opts.mcpTurnProvider === "function" ? opts.mcpTurnProvider : null;
    this.defaultTimeoutMs = opts.defaultTimeoutMs || 10000;
    // Memory guard: a runaway producer (e.g. `yes`) must not grow the Node
    // heap without bound. The full stream is still consumed so the sentinels
    // resolve; only the retained output is capped.
    this.maxOutputBytes = Number(opts.maxOutputBytes) > 0 ? Number(opts.maxOutputBytes) : 4 * 1024 * 1024;
    this.baseEnv = buildSanitizedEnv({ ...(process.env || {}), ...(opts.env || {}) });
    this.child = null;
    this.pid = 0;
    this.turn = 0;
    this.stdoutBuf = "";
    this._exitInfo = null;
    this.turnState = null;
    this.killed = false;
    this.stateKeys = [];
    this.notices = [];
    onExit(() => this.kill("SIGKILL"));
  }

  get alive() { return this.child != null; }

  /** Spawn bash + load helpers + restore the previous AGENT_STATE snapshot. */
  async start() {
    if (this.child) return;
    this.killed = false;
    // RF-XLANG-02: the native snapshot + the shared KV sidecar live under the
    // state directory; ensure it exists before bash tries to write there.
    if (this.statePath) {
      try { mkdirSync(dirname(this.statePath), { recursive: true, mode: 0o700 }); } catch { /* best-effort */ }
    }
    this._reapStalePid();
    const child = spawn(this.bin, ["--noprofile", "--norc"], {
      cwd: this.cwd,
      env: this.baseEnv,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.pid = child.pid || 0;
    this.stdoutBuf = "";
    this._exitInfo = null;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => this._onStdout(d));
    child.stderr.on("data", (d) => this._onStderr(d));
    child.on("error", (err) => this._settleTurnFailure("shell spawn error: " + err.message));
    // 'exit' fires before stdio may be fully drained; record the status and
    // finalize on 'close' so the last stdout chunk is never lost (exit 0 race).
    child.on("exit", (code, sig) => {
      if (this.child === child) this._exitInfo = { code: code == null ? -1 : code, signal: sig || null };
      if (this.child === child) this._removePidFile();
    });
    child.on("close", () => {
      if (this.child === child) this.child = null;
      // Only the child that owns the pending turn may finalize it: a timed-out
      // child closing late must NOT resolve the NEXT turn (RF-SH-018 respawn).
      this._onClosed(child);
    });
    this._writePidFile();
    // RF-NMCP-017: native MCP surface for bash — functions over the one-shot CLI
    // (same JSON protocol as the host-call channel). dist/mcp/cli.js in the
    // published layout; src/mcp/cli.ts when running from source (tests/dev).
    const mcpCli = [new URL("../mcp/cli.js", import.meta.url), new URL("../mcp/cli.ts", import.meta.url)]
      .map((u) => fileURLToPath(u))
      .find((p) => existsSync(p)) ?? fileURLToPath(new URL("../mcp/cli.js", import.meta.url));
    const pre = [
      "set +H 2>/dev/null || true",
      "POLYREPL_MCP_CLI=" + JSON.stringify(mcpCli),
      "mcp_servers() { bun \"$POLYREPL_MCP_CLI\" servers 2>/dev/null; }",
      "mcp_tools() { bun \"$POLYREPL_MCP_CLI\" tools \"$1\" 2>/dev/null; }",
      "mcp_call() { local __polyrepl_args=\"${3}\"; [ -z \"$__polyrepl_args\" ] && __polyrepl_args='{}'; POLYREPL_MCP_TURN_ID=\"${POLYREPL_MCP_TURN_ID:-}\" POLYREPL_MCP_TURN_DIR=\"${POLYREPL_MCP_TURN_DIR:-}\" bun \"$POLYREPL_MCP_CLI\" call \"$1\" \"$2\" \"$__polyrepl_args\" 2>/dev/null; }",
      "shopt -s expand_aliases 2>/dev/null || true",
      "declare -A AGENT_STATE 2>/dev/null || true",
      "__polyrepl_persist() { local __p=\"$1\"; " + buildStateDumpScript("$__p") + "; }",
      // RF-SH-006: the runtime discovery surface (helpers.catalog/list/search/help)
      // needs the pack directories; colon-separated for multi-dir sessions.
      this.helpersDirs.length > 0
        ? "POLYREPL_HELPERS_DIR=" + JSON.stringify(this.helpersDirs.join(":"))
        : "unset POLYREPL_HELPERS_DIR 2>/dev/null || true",
      ...this.helpersDirs.map((d) => 'for __f in "' + d + '"/*.sh; do [ -r "$__f" ] && . "$__f"; done 2>/dev/null || true'),
      this.statePath ? '[ -s "' + this.statePath + '" ] && . "' + this.statePath + '" >/dev/null 2>&1 || true' : "true",
    ];
    child.stdin.write(pre.join("\n") + "\n");
  }

  /**
   * Execute one turn. Returns { ok, output, stderr, exitCode, keys, error? }.
   * Empty code is a no-op (RF-SH-017).
   */
  async execute(code, opts = {}) {
    if (this.killed) throw new Error("shell session closed explicitly");
    await this.start();
    const trimmed = String(code == null ? "" : code);
    if (trimmed.trim() === "") {
      return { ok: true, output: "", stderr: "", exitCode: 0, keys: this.stateKeys.slice(), skipped: true };
    }
    // RF-SH-020/021 + audit P-07: destructive ops require explicit confirmation.
    const risk = classifyShellRisk(trimmed);
    if (risk.risky && opts.allowUnsafe !== true && !shellUnsafeConfirmed()) {
      return {
        ok: false,
        output: "",
        stderr: "",
        exitCode: 126,
        keys: this.stateKeys.slice(),
        error: "blocked by SHREPL safety gate: " + risk.reasons.join("; ") + " (export __polyrepl_unsafe_confirm__=1 to run this turn)",
      };
    }
    if (this.turnState) throw new Error("shell session busy: previous turn still running");
    const nonce = ++this.turn + "_" + (this.pid || process.pid);
    // RF-XLANG-02: internal plumbing turns (learner context read/write) set
    // `sharedState: false` so they neither receive shared keys nor trigger
    // another full merge of the canonical map for no state change.
    const sharedBridge = opts.sharedState !== false && !!this.stateJsonPath;
    const ts = {
      nonce,
      startTag: "POLYREPL_MARK_" + nonce + "_START",
      endTag: "POLYREPL_MARK_" + nonce + "_END",
      output: [],
      stderr: [],
      keys: [],
      started: false,
      exitCode: 0,
      sharedBridge,
    };
    this.turnState = ts;
    const timeoutMs = Math.max(1, Number(opts.timeoutMs) || this.defaultTimeoutMs);
    return new Promise((resolve) => {
      ts.resolve = resolve;
      ts.child = this.child;
      ts.timeoutMs = timeoutMs;
      if (opts.signal) {
        if (opts.signal.aborted) {
          this.turnState = null;
          resolve({ ok: false, output: "", stderr: "", exitCode: 130, keys: [], error: "turn cancelled by abort signal" });
          return;
        }
        ts.signal = opts.signal;
        ts.onAbort = () => {
          if (this.turnState !== ts) return;
          this._killGroup("SIGKILL");
          this.child = null;
          this._finalizeTurn({ ok: false, error: "turn cancelled by abort signal", exitCode: 130 });
        };
        opts.signal.addEventListener("abort", ts.onAbort, { once: true });
      }
      ts.timer = setTimeout(() => this._handleTimeout(ts), timeoutMs);
      const persist = this.statePath ? '__polyrepl_persist "' + this.statePath + '"' : ":";
      // RF-NMCP-020: publish THIS turn's budget to the shell before the user
      // code runs; `mcp_call` forwards it to the one-shot CLI process.
      const mcpTurn = this.mcpTurnProvider ? this.mcpTurnProvider() : null;
      const mcpTurnLines = [
        "POLYREPL_MCP_TURN_ID=" + shellQuote(mcpTurn ? mcpTurn.id : ""),
        "POLYREPL_MCP_TURN_DIR=" + shellQuote(mcpTurn ? mcpTurn.dir : ""),
      ];
      // RF-XLANG-02: inject shared keys the live shell is missing. Injected
      // lines run before the START sentinel, so they never enter the turn output.
      const injectLines = sharedBridge ? this._sharedStateInjectionLines() : [];
      const lines = [
        ...injectLines,
        persist,
        ...mcpTurnLines,
        "printf 'POLYREPL_MARK_" + nonce + "_START\\n'",
        "{",
        trimmed,
        "} 2>&1",
        "__polyrepl_rc=$?",
        persist,
        // RF-XLANG-02: publish the post-turn state for the JSON merge.
        sharedBridge && this.statePath ? buildStateKvCall(this.statePath + ".kv") : ":",
        'for __k in "${!AGENT_STATE[@]}"; do printf \'POLYREPL_KEY:' + nonce + ':%s\\n\' "$__k"; done 2>/dev/null || true',
        "printf 'POLYREPL_MARK_" + nonce + "_END:%s\\n' \"$__polyrepl_rc\"",
        "",
      ];
      this.child.stdin.write(lines.join("\n"), (err) => {
        if (err) this._settleTurnFailure("stdin write failed: " + err.message, ts);
      });
    });
  }

  /**
   * RF-XLANG-02: lines that make shared-map keys visible to the live shell.
   * Keys the session already owns are skipped (checks actual last-known state,
   * never re-sends large values that were already injected/restored).
   */
  _sharedStateInjectionLines() {
    if (!this.stateJsonPath) return [];
    let shared = {};
    try { shared = readSharedState(this.stateJsonPath); } catch { return []; }
    // RF-XLANG-05: inject keys the shell lacks OR whose shared value changed since
    // this shell last published it (another REPL updated it); unchanged keys are skipped.
    const changed = {};
    for (const key of Object.keys(shared)) {
      const value = jsonValueToShellString(shared[key]);
      if (this.knownShellKeys.has(key) && this.lastSyncedValues.get(key) === value) continue;
      changed[key] = shared[key];
    }
    return buildSharedStateInjections(changed, { overwrite: true });
  }

  /**
   * RF-XLANG-02: merge the framed turn's AGENT_STATE into the canonical JSON.
   * Best-effort by contract: a merge failure never breaks a shell turn. The
   * last-known key set is refreshed from the ACTUAL dumped state so a respawn
   * that lost keys re-injects them on the next turn.
   */
  _syncSharedStateFromKv(ts) {
    if (!this.statePath || !this.stateJsonPath) return;
    const kvPath = this.statePath + ".kv";
    if (!existsSync(kvPath)) return;
    let rows = {};
    try {
      rows = decodeStateKvBuffer(readFileSync(kvPath));
    } catch {
      return;
    }
    // RF-XLANG-04: consume the sidecar exactly once (no state residue).
    try { unlinkSync(kvPath); } catch { /* already gone */ }
    const current = new Set(Object.keys(rows));
    // RF-XLANG-04: keys this session owned on the previous sync and dropped now
    // (`unset`) are removed from the canonical map; foreign keys are untouched.
    const removed = [...this.knownShellKeys].filter((key) => !current.has(key));
    this.knownShellKeys = current;
    this.lastSyncedValues = new Map(Object.entries(rows));
    const report = { path: this.stateJsonPath };
    try {
      mergeSharedStateJson(this.stateJsonPath, agentStateKvToJson(rows), {
        timeoutMs: this.sharedStateLockTimeoutMs,
        removed,
      });
      report.keys = current.size;
      if (removed.length > 0) report.removed = removed.length;
    } catch (err) {
      report.error = err && err.message ? err.message : String(err);
    }
    if (ts) ts.sharedState = report;
  }

  /** Close the session (SIGKILL by default) and remove the pid file. */
  kill(signal) {
    this.killed = true;
    const child = this.child;
    this.child = null;
    this._killGroup(signal || "SIGKILL");
    if (child) {
      try { child.stdin.end(); } catch { /* already closed */ }
    }
    this._removePidFile();
  }

  // ---------- internals ----------
  _killGroup(signal, pid) {
    const target = pid || this.pid;
    if (!target) return;
    try { process.kill(-target, signal); } catch {
      try { process.kill(target, signal); } catch { /* already gone */ }
    }
  }

  _pidFilePath() {
    return this.statePath ? this.statePath + ".bash.pid" : null;
  }

  _writePidFile() {
    const p = this._pidFilePath();
    if (!p || !this.pid) return;
    try { writeFileSync(p, JSON.stringify({ pid: this.pid, startedAt: new Date().toISOString() })); } catch { /* best-effort */ }
  }

  _removePidFile() {
    const p = this._pidFilePath();
    if (!p) return;
    try { unlinkSync(p); } catch { /* already gone */ }
  }

  /** Audit P-05/RF-SH-032: kill a live orphan recorded by a previous process. */
  _reapStalePid() {
    const p = this._pidFilePath();
    if (!p || !existsSync(p)) return;
    try {
      const info = JSON.parse(readFileSync(p, "utf8"));
      const pid = Number(info && info.pid);
      const startedAt = Date.parse(info && info.startedAt) || 0;
      if (!pid || pid === process.pid) return;
      if (Date.now() - startedAt < 60000) {
        // Fresh pid file from another live session: do not steal it. Report.
        this.notices.push("another shell session is active (pid " + pid + ")");
        return;
      }
      try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
    } catch { /* corrupt pid file = ignore */ }
  }

  _onStdout(chunk) {
    this.stdoutBuf += chunk;
    for (;;) {
      const nl = this.stdoutBuf.indexOf("\n");
      if (nl < 0) break;
      const line = this.stdoutBuf.slice(0, nl).replace(/\r$/, "");
      this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
      this._onLine(line);
    }
  }

  _onStderr(chunk) {
    const ts = this.turnState;
    if (ts) ts.stderr.push(chunk);
  }

  _onLine(line) {
    const ts = this.turnState;
    if (!ts) return;
    let rest = line;
    if (!ts.started) {
      const si = rest.indexOf(ts.startTag);
      if (si < 0) return; // infrastructure noise before our frame
      ts.started = true;
      rest = rest.slice(si + ts.startTag.length);
    }
    // The previous command may END WITHOUT A NEWLINE (e.g. `printf %s`), so
    // the sentinels/keys can be glued to the tail of the user output. Search
    // for the nonce-scoped end tag anywhere in the line and strip key records.
    const ei = rest.indexOf(ts.endTag + ":");
    let body = ei >= 0 ? rest.slice(0, ei) : rest;
    const keyRe = new RegExp("POLYREPL_KEY:" + ts.nonce + ":([^\\r\\n]*)", "g");
    body = body.replace(keyRe, (_m, key) => { ts.keys.push(key); return ""; });
    if (body.length > 0) {
      const kept = ts.outputBytes || 0;
      if (kept + body.length <= this.maxOutputBytes) {
        ts.output.push(body);
        ts.outputBytes = kept + body.length;
      } else {
        const room = Math.max(0, this.maxOutputBytes - kept);
        if (room > 0) ts.output.push(body.slice(0, room));
        ts.outputBytes = this.maxOutputBytes;
        ts.outputTruncated = true;
      }
    }
    if (ei >= 0) {
      ts.exitCode = parseInt(rest.slice(ei + ts.endTag.length + 1), 10) || 0;
      // RF-XLANG-02: only a fully framed turn publishes state to the canonical map.
      if (ts.sharedBridge) this._syncSharedStateFromKv(ts);
      this._finalizeTurn({ ok: true, exitCode: ts.exitCode });
    }
  }

  _handleTimeout(ts) {
    if (this.turnState !== ts) return;
    const pid = this.pid;
    this._killGroup("SIGTERM", pid);
    if (this.child) this.child = null;
    // Capture the pid: by the time the escalation fires `this.pid` may already
    // point at a NEW session (a respawn between turns must not be SIGKILLed).
    setTimeout(() => this._killGroup("SIGKILL", pid), 2000).unref?.();
    this._finalizeTurn({
      ok: false,
      error: "execution timed out after " + ts.timeoutMs + "ms",
      exitCode: 124,
      timedOut: true,
    });
  }

  _settleTurnFailure(message, ts) {
    const target = ts || this.turnState;
    if (!target || this.turnState !== target) return;
    this._finalizeTurn({ ok: false, error: message, exitCode: -1 });
  }

  _finalizeTurn(status) {
    const ts = this.turnState;
    if (!ts) return;
    this.turnState = null;
    clearTimeout(ts.timer);
    if (ts.signal && ts.onAbort) ts.signal.removeEventListener("abort", ts.onAbort);
    this.stateKeys = ts.keys.slice();
    const result = {
      ok: status.ok === true,
      output: ts.output.join("\n"),
      stderr: ts.stderr.join(""),
      exitCode: status.exitCode != null ? status.exitCode : ts.exitCode,
      keys: this.stateKeys.slice(),
    };
    if (status.error) result.error = status.error;
    if (ts.sharedState) result.sharedState = ts.sharedState;
    if (status.timedOut) result.timedOut = true;
    if (status.shutdown) result.shutdown = true;
    if (ts.outputTruncated) result.outputTruncated = true;
    if (ts.resolve) ts.resolve(result);
  }

  /** 'close' handler: all stdio drained, safe to finalize a pending turn. */
  _onClosed(child) {
    const ts = this.turnState;
    if (!ts || (child && ts.child !== child)) return;
    const info = this._exitInfo || { code: -1, signal: null };
    if (this.child === null) this._exitInfo = null;
    if (info.code === 0 && !info.signal) {
      // RF-SH-019: user ran `exit 0` — graceful shutdown, last snapshot kept.
      this._finalizeTurn({ ok: true, exitCode: 0, shutdown: true });
    } else {
      this._finalizeTurn({
        ok: false,
        error: "shell exited before sentinel (status " + info.code + (info.signal ? ", signal " + info.signal : "") + ")",
        exitCode: info.code,
      });
    }
  }
}

// ---------- Defense-in-depth startup probe (audit P-05) ----------
/** Returns the bash --version banner (or '' if not on PATH). */
export function probeBashVersion() {
  const r = spawnShellSync("echo $BASH_VERSION", { timeoutMs: 2000 });
  return (r.stdout || "").trim();
}

// ---------- process exit safety hook (audit P-05) ----------
// Host can register a cleanup callback to SIGTERM orphan bash subprocesses.
const _exitCallbacks = [];
let _exitHooksInstalled = false;
/** Register a callback to run on Node process.exit. */
export function onExit(cb) {
  if (typeof cb === "function") {
    _exitCallbacks.push(cb);
    installExitHooks();
  }
}
/** Run all registered exit callbacks (host may invoke before dying). */
export function runExitHooks() {
  while (_exitCallbacks.length) {
    const cb = _exitCallbacks.pop();
    try { cb(); } catch { /* best-effort */ }
  }
}
/**
 * Audit P-05: host-side safety net. When a long-lived ShellSession registers
 * an onExit() cleanup callback, install process-level exit/SIGTERM handlers so
 * an orphaned bash process cannot outlive the Node process (audit F-05).
 * Idempotent; no-op until the first registration.
 */
function installExitHooks() {
  if (_exitHooksInstalled) return;
  _exitHooksInstalled = true;
  process.on("exit", () => runExitHooks());
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      runExitHooks();
      process.exit(0);
    });
  }
}
