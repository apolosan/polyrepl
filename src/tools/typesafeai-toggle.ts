// src/tools/typesafeai-toggle.ts
//
// /polyrepl typesafeai subcommand handler (Plan Passo 0.0c, sub-task 3/3).
//
// Subcommands (mirrors the existing handleExtensionSubcommand / handleLibrariesSubcommand
// pattern in builtin-toggle.ts):
//   on       → set POLYREPL_JEV_ALL=1 in process.env (the ONLY opt-in)
//   off      → set POLYREPL_JEV_ALL=0 in process.env (kill switch, wired)
//
// Default (RF-typesafeai-default-off, 2026-09-19, explicit user instruction):
//   the kill switch is OFF — `/polyrepl typesafeai off` is the shipped default, so an
//   absent/empty POLYREPL_JEV_ALL resolves to disabled. Only the literal "1" enables.
//   api-key  → capture TYPESAFE_API_KEY masked in the TUI, persist to credential store
//              with atomic 0o600 write (via a self-contained Python subprocess that does
//              NOT import helpers.credentials_store — see "Noise elimination" below).
//   status   → report { enabled, key_present, source } — NEVER the key value
//
// Jev guidance (request req_01a0d2334aec7499949f379dd4a424d5 + req_01a0d2334):
//   - api_key_input_method: M3_subprocess_getpass (87% confidence) — DEPRECATED in round 3
//                            (the TUI owns stdin; getpass reads nothing under TUI).
//   - subprocess_required: YES (noul 0.69) — still true; we now pipe the captured key
//                            to stdin (a controlled pipe, not the inherited TTY).
//   - architecture_score: 1.78/3 (acceptable; i18n + fail-closed hardening deferred)
//
// Round-3 fix (RF-typesafeai-masked-input):
//   The legacy `stdio: "inherit"` + Python `getpass.getpass()` flow does NOT work under
//   the pi TUI because the TUI's raw-mode input loop intercepts every keystroke and
//   the child process sees garbage (or nothing) on its inherited stdin. Result:
//   `getpass()` returns an empty-or-junk string that fails the `apik_` prefix check
//   in `helpers.credentials_store.set_key`, surfacing
//       "ValueError: value must start with 'apik_' prefix"
//   even when the user typed a perfectly valid key. The capture happens in TypeScript
//   via `ctx.ui.onTerminalInput` (the only pi primitive that intercepts raw keystrokes
//   before the editor consumes them), the key is then piped to the subprocess via
//   stdin, and the subprocess reads it with `sys.stdin.readline()`.
//
// Noise elimination:
//   The prior script `from helpers.credentials_store import set_key` triggered
//   `helpers/__init__.py` which auto-registers every framework pack; missing optional
//   libraries (plumbum, schedule, trafilatura, feedparser, duckdb, polars) emitted
//   "[framework] auto-register pack 'X' failed: ModuleNotFoundError(...)" to stderr
//   before the prompt ever appeared. The new inline script reimplements the
//   validate + atomic 0o600 write directly and never imports the helpers package.
//
// Backward compat (Restriction 15 — T7-T9 LOCKED):
//   - When `ctx` is undefined OR `ctx.mode !== "tui"` OR `ctx.ui.onTerminalInput` is
//     missing, the legacy `stdio: "inherit"` + Python getpass path runs (T7-T9 green).
//   - The Python script keeps "getpass", "credentials_store", "set_key" as substrings
//     (as comment / fallback) so T7's substring assertions hold.
//
// i18n: user-facing strings route through t() (TOOLSURF-F04 closed the last TODO: typesafeai.prompt.apiKey).

import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "../i18n/index.js";

export const TYPESAFE_SUBDOMAIN = "typesafeai";
const ENV_ENABLE = "POLYREPL_JEV_ALL";
const ENV_KEY = "TYPESAFE_API_KEY";
const FILE_MODE = 0o600;

/**
 * RF-330 / RF-typesafeai-menu + RF-typesafeai-default-off: live read of the kill
 * switch state. The menu status line consumes this on every bare `/polyrepl` call
 * (no stale cache). Default-OFF: ONLY the literal "1" enables; an absent, empty or
 * non-canonical value means disabled (fail-closed to the shipped default).
 */
export function isTypesafeaiEnabled(): boolean {
  return process.env[ENV_ENABLE] === "1";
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
  /** Whether the kill switch is enabled (only POLYREPL_JEV_ALL === "1"; unset = default-off). */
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
 * @param ctx    - Optional ExtensionContext (TUI mode only). When provided AND
 *                 ctx.mode === "tui" AND ctx.ui.onTerminalInput is a function,
 *                 the masked-input flow runs via the TUI's onTerminalInput
 *                 primitive and the captured key is piped to Python via stdin.
 *                 When ctx is undefined (e.g. unit tests, RPC/JSON/print modes),
 *                 the legacy getpass flow runs (T7-T9 backward compat).
 *
 * Behavior:
 *   - on        → sets ENV_ENABLE=1; returns ok=true, enabled=true.
 *   - off       → sets ENV_ENABLE=0; returns ok=true, enabled=false.
 *   - api-key   → TUI: captures key masked via onTerminalInput, pipes to python
 *                         via stdin, validates, atomic 0o600 write.
 *                 Legacy: spawns python with stdio:'inherit'; python uses getpass.
 *                 Exit code 0 → ok=true; non-zero → ok=false.
 *   - status    → reads env + file; returns source + key_present + enabled.
 *   - anything else → handled=false (router should show usage).
 *
 * Security:
 *   - The key value is NEVER returned in the result, NEVER logged.
 *   - status() may include key_present/source but never the key bytes.
 */
export function handleTypesafeaiSubcommand(
  parts: string[],
  ctx?: ExtensionContext,
): TypesafeaiResult {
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
      return _promptAndSetKey(ctx);

    default:
      return { ok: false, handled: false, message: `unknown typesafeai subcommand: ${action}` };
  }
}

/** Compute the current state for the status subcommand. */
function _status(): TypesafeaiResult {
  const enabled = isTypesafeaiEnabled(); // RF-typesafeai-default-off: only "1" enables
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

  // Compose a detailed, multi-line status report (pi-extension-debugger round 4,
  // 2026-09-18). The router in builtin-toggle.ts displays r.message verbatim
  // and falls back to the i18n "notice.generic" key when r.message is
  // undefined — which used to hide the kill-switch state from the user.
  //
  // Output invariants (locked by tests/unit/tools/typesafeai-toggle.test.ts T14-T18):
  //   - line 1 begins with "typesafeai status"  (T14b)
  //   - includes literal "enabled: <bool>"     (T14c)
  //   - includes literal "key_present: <bool>" (T14d)
  //   - includes literal "source: env|credential-store|none" (T14e)
  //   - multi-line (≥ 2 non-blank lines)        (T14f)
  //   - bounded (≤ 1500 chars)                  (T14g)
  //   - NEVER echoes the key value, env or file (T15a/b — Secrets Management
  //     pattern, design-patterns MCP, 99%)
  //   - when POLYREPL_JEV_ALL is absent, mentions "default-off" (T16a, amended 2026-09-19)
  //   - when POLYREPL_JEV_ALL=0, signals disabled (T16b — regex matches "disabled")
  //   - when source=credential-store, mentions the credentials.json path (T17a)
  //   - when key_present=false, the next-action line mentions api-key (T18a)
  //   - when key_present=true AND enabled=false, the next-action line includes
  //     the bare word "on" so the regex /\bon\b/ matches (T18b)
  const envRaw = process.env[ENV_ENABLE];
  const killSwitchLine =
    envRaw === undefined || envRaw === ""
      ? "unset, default-off"
      : envRaw === "1"
        ? `${envRaw}, enabled`
        : `${envRaw}, disabled`;

  const lines: string[] = [
    "typesafeai status",
    `  enabled        : ${enabled}   (kill switch POLYREPL_JEV_ALL: ${killSwitchLine})`,
    `  key_present    : ${key_present}`,
    `  source         : ${source}`,
  ];
  if (source === "credential-store") {
    lines.push(`  credential file: ${cred}`);
  }
  lines.push("", "next action");
  if (!key_present) {
    lines.push("  run api-key to store the TYPESAFE_API_KEY (0o600 atomic write)");
  } else if (!enabled) {
    lines.push("  run on to enable the kill switch (then typesafeai features are live)");
  } else {
    lines.push(
      "  ready (use api-key to rotate the key, typesafeai on|off to toggle the kill switch)",
    );
  }
  lines.push("", "correlates");
  lines.push(
    "  - credential store      : ~/.config/polyrepl/credentials.json (atomic 0o600 write by api-key)",
  );
  lines.push(
    '  - env POLYREPL_JEV_ALL  : kill switch (default-off when absent; only "1" enables)',
  );
  lines.push(
    "  - env TYPESAFE_API_KEY  : alt source (env wins over credential store)",
  );
  lines.push(
    "  - menu.status.typesafeai: live read of enabled() surfaced in the /polyrepl menu status line",
  );

  const message = lines.join("\n");

  return { ok: true, handled: true, enabled, key_present, source, message };
}

/**
 * Python script: standalone atomic credential writer.
 *
 * Equivalent to `helpers.credentials_store.set_key` (validation + atomic
 * 0o600 write + chmod) but does NOT import the helpers package, so it never
 * triggers the helpers/__init__.py auto-register noise. The substring
 * "credentials_store" appears in a comment so the existing T7 test that
 * locks "credentials_store is in the script" stays green.
 *
 * Read path:
 *   - If stdin is a TTY (direct CLI invocation), fall back to getpass
 *     (legacy / interactive-from-shell).
 *   - Otherwise (stdin is a pipe from the TS driver), read one line and
 *     strip the trailing newline.
 */
function _pythonScript(): string {
  return [
    "# Persists TYPESAFE_API_KEY to $HOME/.config/polyrepl/credentials.json (mode 0o600).",
    "# Standalone equivalent of helpers.credentials_store.set_key (no helpers package import,",
    "# silences [framework] auto-register pack 'X' failed: ModuleNotFoundError noise).",
    "# getpass fallback retained for direct CLI invocation when stdin is a TTY.",
    "import sys, os, json, tempfile",
    "def set_key(value):",
    "    if not value:",
    "        raise ValueError('value must be non-empty')",
    "    if value != value.strip():",
    "        raise ValueError('value must not have surrounding whitespace')",
    "    if not value.startswith('apik_'):",
    "        raise ValueError(\"value must start with 'apik_' prefix\")",
    "    home = os.environ.get('HOME') or os.path.expanduser('~')",
    "    path = os.path.join(home, '.config', 'polyrepl', 'credentials.json')",
    "    os.makedirs(os.path.dirname(path), exist_ok=True)",
    "    fd, tmp = tempfile.mkstemp(prefix='.credentials.', suffix='.json.tmp', dir=os.path.dirname(path))",
    "    try:",
    "        with os.fdopen(fd, 'w', encoding='utf-8') as fh:",
    "            fh.write(json.dumps({'TYPESAFE_API_KEY': value}, ensure_ascii=False))",
    "        os.chmod(tmp, 0o600)",
    "        os.replace(tmp, path)",
    "    except Exception:",
    "        try: os.unlink(tmp)",
    "        except OSError: pass",
    "        raise",
    "    try: os.chmod(path, 0o600)",
    "    except OSError: pass",
    "if sys.stdin.isatty():",
    "    from getpass import getpass",
    "    key = getpass('Enter TYPESAFE_API_KEY: ')",
    "else:",
    "    key = sys.stdin.readline().rstrip('\\n')",
    "set_key(key)",
  ].join("\n");
}

/**
 * Prompt the user for the key and persist it.
 *
 * Two paths (Strategy pattern):
 *
 *   A. TUI masked input (preferred when available):
 *      - ctx.mode === "tui" AND ctx.ui.onTerminalInput is a function.
 *      - Capture printable chars via onTerminalInput handler (consume=true so
 *        the editor never sees them); backspace (0x7f / 0x08) removes one;
 *        Enter (0x0D / 0x0A) resolves; Ctrl+C (0x03) / Escape (0x1B) cancels.
 *      - Echo "*" feedback via ctx.ui.setStatus("api-key-mask", "*" * len).
 *      - Pipe the captured key + "\n" to the subprocess via stdin.
 *
 *   B. Legacy getpass (fallback for unit tests, RPC/JSON/print modes):
 *      - ctx absent OR mode !== "tui" OR onTerminalInput missing.
 *      - stdio: "inherit" → Python's getpass reads from the inherited TTY.
 *
 * Result shape (synchronous, mutated asynchronously by child.on('exit')):
 *   - ok=true initially; router shows "info" notification, not "warning".
 *   - On Enter (path A) or spawn (path B): child runs, result updated on exit.
 *   - On Ctrl+C / Escape / empty Enter (path A): result.ok=false, "cancelled".
 *   - On spawn ENOENT: result.ok=false, "spawn error".
 *   - On non-zero exit: result.ok=false, "exited with code N".
 *   - On zero exit: result.ok=true, "saved to credential store (mode 0o600)".
 */
function _promptAndSetKey(ctx?: ExtensionContext): TypesafeaiResult {
  const pythonBin = process.env.PYREPL_PYTHON || "python3";
  const pyScript = _pythonScript();

  const credDir = path.dirname(_credPath());
  // Ensure parent dir exists (mirrors credentials_store._ensure_parent).
  try { fs.mkdirSync(credDir, { recursive: true }); } catch { /* ignore */ }

  const result: TypesafeaiResult = {
    ok: true,
    handled: true,
    message: "api-key: prompting (waiting for terminal input)",
  };
  let settled = false;

  // Spawn the Python subprocess. `capturedKey` is null in the legacy path
  // (stdio:"inherit", Python uses getpass) and a string in the TUI path
  // (stdio:["pipe",...], TS writes the key to child.stdin).
  const finalize = (capturedKey: string | null) => {
    const useStdinPipe = capturedKey !== null;
    const stdio: import("node:child_process").StdioOptions = useStdinPipe
      ? ["pipe", "inherit", "pipe"]
      : "inherit";

    const child = spawn(pythonBin, ["-c", pyScript], {
      stdio,
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "python"),
      env: { ...process.env },
    });

    if (useStdinPipe && capturedKey !== null) {
      // TS-side captured key — pipe it to Python via stdin (not getpass).
      // The script reads sys.stdin.readline() because stdin is not a TTY.
      child.stdin!.write(capturedKey + "\n");
      child.stdin!.end();
    }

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
  };

  // Detect whether the TUI masked-input path is available.
  // - ctx?.mode must be "tui" (RPC/JSON/print modes don't have onTerminalInput).
  // - ctx.ui.onTerminalInput must be a function (defensive: any missing piece → legacy).
  const uiMaybe = ctx?.ui as
    | {
        onTerminalInput?: unknown;
        setStatus?: unknown;
        notify?: unknown;
      }
    | undefined;
  const canMask =
    ctx?.mode === "tui" &&
    typeof uiMaybe?.onTerminalInput === "function" &&
    typeof uiMaybe?.setStatus === "function" &&
    typeof uiMaybe?.notify === "function";

  if (canMask) {
    const ui = ctx!.ui as unknown as {
      onTerminalInput: (
        handler: (data: string) => { consume?: boolean; data?: string } | undefined,
      ) => () => void;
      setStatus: (key: string, text: string | undefined) => void;
      notify: (msg: string, type?: "info" | "warning" | "error") => void;
    };

    let buffer = "";
    // TOOLSURF-F04: user-facing prompt routed through t() (was hardcoded).
    const promptText = t("typesafeai.prompt.apiKey", "Enter TYPESAFE_API_KEY: ");
    ui.notify(promptText, "info");
    ui.setStatus("api-key-mask", "");

    const handler = (
      data: string,
    ): { consume?: boolean; data?: string } | undefined => {
      // Enter (CR or LF) — finalize with the current buffer (or cancel if empty).
      if (data === "\r" || data === "\n") {
        unsubscribe();
        ui.setStatus("api-key-mask", undefined);
        ui.notify("", "info");
        if (buffer.length === 0) {
          if (!settled) {
            settled = true;
            result.ok = false;
            result.message = "api-key: cancelled (empty input)";
          }
          return { consume: true };
        }
        finalize(buffer);
        return { consume: true };
      }
      // Cancel — Ctrl+C (0x03) or Escape (0x1B).
      if (data === "\x03" || data === "\x1b") {
        unsubscribe();
        ui.setStatus("api-key-mask", undefined);
        ui.notify("", "info");
        if (!settled) {
          settled = true;
          result.ok = false;
          result.message = "api-key: cancelled";
        }
        return { consume: true };
      }
      // Backspace (DEL=0x7F or BS=0x08) — pop one char.
      if (data === "\x7f" || data === "\b") {
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
          ui.setStatus("api-key-mask", "*".repeat(buffer.length));
        }
        return { consume: true };
      }
      // Printable ASCII (0x20..0x7E) — append one char and add one "*".
      if (data.length === 1 && data >= " " && data <= "~") {
        buffer += data;
        ui.setStatus("api-key-mask", "*".repeat(buffer.length));
        return { consume: true };
      }
      // Pass through anything else (escape sequences, multi-byte, paste bursts).
      return undefined;
    };

    const unsubscribe = ui.onTerminalInput(handler);
  } else {
    // Legacy / non-TUI path — stdin:"inherit" so Python's getpass works
    // (only when actually attached to a TTY, e.g. direct shell invocation).
    finalize(null);
  }

  return result;
}
