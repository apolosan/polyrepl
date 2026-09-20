// src/repl/credential_env.ts
//
// RF-typesafeai-credential-ts: TS-side mirror of helpers/credentials_store.load_into_env().
//
// Bug being fixed (pi_debug_typesafeai_round4_session):
//   process.env.TYPESAFE_API_KEY was only populated by helpers/credentials_store.load_into_env()
//   INSIDE the Python kernel process. The TS host (reflection.ts, reflection_jev_gate.ts,
//   jev_pre_router.ts, jev_rerank.ts, citation_check.ts, etc.) read process.env.TYPESAFE_API_KEY
//   directly, so the credential stored via `/polyrepl typesafeai api-key` was invisible
//   to the TS-side Jev entry points (symptom: "(Jev provider not configured)" even when
//   the credential file is present and valid).
//
// Contract (mirrors helpers/credentials_store.load_into_env exactly):
//   - Env var name : "TYPESAFE_API_KEY"
//   - File path    : $HOME/.config/polyrepl/credentials.json
//   - Setdefault   : env var wins (setdefault semantics); the file is only consulted
//                    when env is unset
//   - File mode    : 0o600 only — refuse any group/other bit (security posture)
//   - JSON shape   : { "TYPESAFE_API_KEY": "<string>" }  (root MUST be an object)
//   - Idempotent   : calling loadIntoEnv() twice does not clobber an already-loaded env
//
// This module is the Strategy seam for TS-side credential discovery. It is intentionally
// PURE (no subprocess, no kernel) — it only uses node:fs. The Python side does the same
// with stdlib only. If a future iteration adds a richer discovery mechanism (e.g. a
// project-level override), this module is the single place to extend.
//
// Design patterns:
//   - Memento: persist state to disk (Python store) and restore on next session
//   - Façade:  single module exposes loadIntoEnv + resetCredentialEnvForTests
//   - Mirror pattern: TS-side mirrors Python-side semantics to avoid drift

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ENV_KEY = "TYPESAFE_API_KEY";
const FILE_NAME = "credentials.json";
const DIR_PARTS = [".config", "polyrepl"];
const REQUIRED_MODE = 0o600;
const LEAKY_MODE_MASK = 0o077; // any of group/other bits ⇒ refuse

export type CredentialEnvReason =
  | "file_missing"
  | "env_already_set"
  | "insecure_mode"
  | "invalid_json"
  | "no_key_field"
  | "no_home";

export interface CredentialEnvResult {
  loaded: boolean;
  reason?: CredentialEnvReason;
  source?: "env" | "credential-store";
}

/**
 * Resolve the credential file path under $HOME/.config/polyrepl/.
 * Honours $HOME (overrides os.homedir) to match Python's behaviour
 * (Python: `home = os.environ.get("HOME") or Path.home()`).
 *
 * `homedirFn` is injectable for testing — production callers pass nothing,
 * tests can force the "no home" branch by passing () => "".
 */
function resolveCredPath(
  homedirFn: () => string = os.homedir,
): { path: string; home: string | null } {
  const envHome = process.env.HOME;
  if (typeof envHome === "string" && envHome.length > 0) {
    return { path: path.join(envHome, ...DIR_PARTS, FILE_NAME), home: envHome };
  }
  let fallback: string;
  try {
    fallback = homedirFn();
  } catch {
    return { path: "", home: null };
  }
  if (!fallback) {
    return { path: "", home: null };
  }
  return { path: path.join(fallback, ...DIR_PARTS, FILE_NAME), home: fallback };
}

/**
 * Read + parse the credential file with the security posture from
 * helpers/credentials_store._read_file. Raises nothing; logs nothing
 * (the Python side logs warnings; the TS side keeps it quiet).
 *
 * Returns:
 *   { ok: true, value: "<key>" }                       on success
 *   { ok: false, reason: "insecure_mode" }            if mode has group/other bits
 *   { ok: false, reason: "invalid_json" }             if JSON is missing/malformed
 *   { ok: false, reason: "no_key_field" }             if root isn't a dict or key is not a string
 */
type ReadResult =
  | { ok: true; value: string }
  | { ok: false; reason: "insecure_mode" | "invalid_json" | "no_key_field" };

function readCredFile(filePath: string): ReadResult {
  let st: fs.Stats;
  try {
    st = fs.statSync(filePath);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  // Mode check FIRST — refuse to read a leaky file (security fail-closed).
  const mode = st.mode & 0o777;
  if (mode & LEAKY_MODE_MASK) {
    return { ok: false, reason: "insecure_mode" };
  }
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf-8");
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, reason: "no_key_field" };
  }
  const value = (data as Record<string, unknown>)[ENV_KEY];
  if (typeof value !== "string" || value.length === 0) {
    return { ok: false, reason: "no_key_field" };
  }
  return { ok: true, value };
}

/**
 * Mirror of helpers/credentials_store.load_into_env() — seed process.env.TYPESAFE_API_KEY
 * from the credential file IF not already set. Uses process.env assignment (not setdefault)
 * because Node's process.env setter is itself a setdefault on POSIX (overwriting an existing
 * var would surprise operators). Idempotent across calls — the second call sees the seeded
 * value and returns "env_already_set".
 *
 * `homedirFn` is injectable for testing (default `os.homedir`); passing a stub returning ""
 * forces the no-home branch without needing to mock the (non-configurable) `os.homedir`.
 */
export function loadIntoEnv(
  homedirFn: () => string = os.homedir,
): CredentialEnvResult {
  // env wins — setdefault semantics, identical to Python.
  const existing = process.env[ENV_KEY];
  if (existing && existing.length > 0) {
    return { loaded: false, reason: "env_already_set", source: "env" };
  }

  const { path: filePath, home } = resolveCredPath(homedirFn);
  if (!filePath || home === null) {
    return { loaded: false, reason: "no_home" };
  }
  if (!fs.existsSync(filePath)) {
    return { loaded: false, reason: "file_missing" };
  }

  const r = readCredFile(filePath);
  if (!r.ok) {
    return { loaded: false, reason: r.reason };
  }

  // Seed the env var.
  process.env[ENV_KEY] = r.value;
  return { loaded: true, source: "credential-store" };
}

/**
 * Test isolation helper — clears the module's internal cached state.
 * Currently the module is stateless (loadIntoEnv reads the file every call),
 * but the helper exists for forward compatibility and for tests that want
 * to assert "called twice" without leaking state between assertions.
 */
export function resetCredentialEnvForTests(): void {
  // No-op today; reserved for future caching.
}
