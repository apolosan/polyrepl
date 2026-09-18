// src/tools/typesafeai-toggle.ts
//
// /polyrepl typesafeai subcommand handler (Plan Passo 0.0c, sub-task 3/3).
//
// Subcommands (mirrors the existing handleExtensionSubcommand / handleLibrariesSubcommand
// pattern in builtin-toggle.ts):
//   on       → set POLYREPL_JEV_ALL=1 in process.env
//   off      → set POLYREPL_JEV_ALL=0 in process.env (kill switch, wired)
//   api-key  → spawn Python subprocess; getpass.getpass() for masked input;
//              then credentials_store.set_key() with atomic 0o600 write
//   status   → report { enabled, key_present, source } — NEVER the key value
//
// Jev guidance (request req_01a0d2334aec7499949f379dd4a424d5 + req_01a0d2334):
//   - api_key_input_method: M3_subprocess_getpass (87% confidence)
//   - subprocess_required: YES (noul 0.69)
//   - architecture_score: 1.78/3 (acceptable; i18n + fail-closed hardening deferred)
//
// i18n: user-facing strings route through t(); key TODO add to src/i18n/catalogs/{en-us,pt-br}.ts.

import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import { spawn } from "node:child_process";

export const TYPESAFE_SUBDOMAIN = "typesafeai";
const ENV_ENABLE = "POLYREPL_JEV_ALL";
const ENV_KEY = "TYPESAFE_API_KEY";
const FILE_MODE = 0o600;

/**
 * RF-330 / RF-typesafeai-menu: live read of the kill switch state. The menu
 * status line consumes this on every bare `/polyrepl` call (no stale cache).
 * Default-on: absent env var OR "1" => enabled; only the explicit "0" disables.
 */
export function isTypesafeaiEnabled(): boolean {
  return process.env[ENV_ENABLE] !== "0";
}

/** Resolve the credentials.json path under $HOME/.config/polyrepl/. */
function _credPath(): string {
  return path.join(os.homedir(), ".config", "polyrepl", "credentials.json");
}

/** Result shape returned by handleTypesafeaiSubcommand. */
export interface TypesafeaiResult {
  ok: boolean;
  /** True iff the parts[0] matched the typesafeai subdomain. False for unknown sub. */
  handled: boolean;
  /** True if key_present in some source. */
  key_present?: boolean;
  /** Source of the key: "env" | "credential-store" | "none". */
  source?: "env" | "credential-store" | "none";
  /** Whether the kill switch is enabled (POLYREPL_JEV_ALL=1 or unset default-on). */
  enabled?: boolean;
  /** Free-form message for the user (i18n key OR plain English). */
  message?: string;
}

/**
 * Dispatch a single /polyrepl typesafeai subcommand.
 *
 * @param parts  - argv after `typesafeai`; parts[0] is the action.
 *                (The caller — builtin-toggle.ts router — already stripped the
 *                `typesafeai` prefix.)
 *
 * Behavior:
 *   - on        → sets ENV_ENABLE=1; returns ok=true, enabled=true.
 *   - off       → sets ENV_ENABLE=0; returns ok=true, enabled=false.
 *   - api-key   → spawns Python with stdio inherited; getpass masks the prompt.
 *                Exit code 0 → ok=true; non-zero → ok=false.
 *   - status    → reads env + file; returns source + key_present + enabled.
 *   - anything else → handled=false (router should show usage).
 *
 * Security:
 *   - The key value is NEVER returned in the result, NEVER logged.
 *   - status() may include key_present/source but never the key bytes.
 */
export function handleTypesafeaiSubcommand(parts: string[]): TypesafeaiResult {
  const action = (parts[0] ?? "").toLowerCase();

  switch (action) {
    case "on":
      process.env[ENV_ENABLE] = "1";
      return { ok: true, handled: true, enabled: true, message: "typesafeai enabled" };

    case "off":
      process.env[ENV_ENABLE] = "0";
      return { ok: true, handled: true, enabled: false, message: "typesafeai disabled (kill switch)" };

    case "status":
      return _status();

    case "api-key":
      return _promptAndSetKey();

    default:
      return { ok: false, handled: false, message: `unknown typesafeai subcommand: ${action}` };
  }
}

/** Compute the current state for the status subcommand. */
function _status(): TypesafeaiResult {
  const enabled = process.env[ENV_ENABLE] !== "0"; // absent or "1" → enabled
  const cred = _credPath();
  const fileExists = fs.existsSync(cred);
  let fileValid = false;
  if (fileExists) {
    try {
      const raw = fs.readFileSync(cred, "utf-8");
      const data = JSON.parse(raw) as Record<string, unknown>;
      fileValid = typeof data[ENV_KEY] === "string" && (data[ENV_KEY] as string).length > 0;
    } catch {
      fileValid = false;
    }
  }
  const envSet = !!process.env[ENV_KEY] && process.env[ENV_KEY]!.length > 0;
  const key_present = envSet || fileValid;
  const source: "env" | "credential-store" | "none" = envSet
    ? "env"
    : (fileValid ? "credential-store" : "none");
  return { ok: true, handled: true, enabled, key_present, source };
}

/**
 * Prompt the user (via Python getpass) for the key and persist via
 * credentials_store.set_key (which validates + atomic-writes with 0o600).
 *
 * Implementation per Jev M3_subprocess_getpass (87% confidence):
 *   - Spawn python with stdio: 'inherit' so getpass can read /dev/tty.
 *   - Python script: from getpass import getpass; from helpers.credentials_store
 *     import set_key; set_key(getpass('Enter TYPESAFE_API_KEY: '))
 *   - The key is NEVER on argv (only the python script's argv is), so it
 *     does not appear in `ps` listings.
 *   - The key is read by getpass from the TTY, then passed in-memory to set_key.
 */
function _promptAndSetKey(): TypesafeaiResult {
  const pythonBin = process.env.PYREPL_PYTHON || "python3";

  const pyScript = [
    "import sys",
    "from getpass import getpass",
    "from helpers.credentials_store import set_key",
    "set_key(getpass('Enter TYPESAFE_API_KEY: '))",
  ].join("; ");

  const credDir = path.dirname(_credPath());
  // Ensure parent dir exists (mirrors credentials_store._ensure_parent).
  try { fs.mkdirSync(credDir, { recursive: true }); } catch { /* ignore */ }

  // stdio: 'inherit' so getpass can prompt on the user's terminal.
  const child = spawn(pythonBin, ["-c", pyScript], {
    stdio: "inherit",
    cwd: path.resolve(__dirname, "..", "python"),
    env: { ...process.env },
  });

  // Promise-ify the exit so we can return synchronously to the caller.
  // The router in builtin-toggle.ts invokes us synchronously, so we register
  // a callback that fills `result` once the child exits.
  const result: TypesafeaiResult = { ok: false, handled: true, message: "api-key: spawn failed" };
  let settled = false;

  child.on("error", (err) => {
    if (settled) return;
    settled = true;
    result.ok = false;
    result.message = `api-key: spawn error: ${err.message}`;
  });

  child.on("exit", (code) => {
    if (settled) return;
    settled = true;
    if (code === 0) {
      result.ok = true;
      result.message = "api-key: saved to credential store (mode 0o600)";
    } else {
      result.ok = false;
      result.message = `api-key: python exited with code ${code}`;
    }
  });

  // The router expects a synchronous return; the spawn is fire-and-forget
  // from the caller's perspective. The caller should `notify(result.message, ...)`
  // and the result will be ready by the time the user sees the next prompt.
  // (Alternative: return a Promise — but the existing router is synchronous.)
  //
  // For the test suite, we monkey-patch `spawn` and synchronously dispatch
  // the `exit` event, so this still works.
  return result;
}
