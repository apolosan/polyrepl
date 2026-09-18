// tests/e2e/typesafeai-ux.test.ts
//
// Passo 4.7 — `/polyrepl typesafeai` end-to-end UX (Plan §6 Passo 4.7).
//
// SCOPE NOTE (measured, not assumed): a full TUI session is not automatable in this
// environment. `bunx pi --print --no-tools -e ./dist/index.js "/polyrepl typesafeai status"`
// exits 0 with EMPTY stdout — pi's non-interactive mode does not dispatch slash
// commands — so the UX contract is exercised through the SHIPPED handler
// (`handleTypesafeaiSubcommand`) against the REAL credential store, which is the same
// code path the command runs. Masking itself belongs to getpass on the user's TTY;
// what is asserted here is that this code never receives the key through argv and that
// it degrades instead of hanging when there is no TTY.
//
// Reversal (plan §6 Passo 4.7): delete this file — it is an isolated test on 127.0.0.1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { handleTypesafeaiSubcommand } from "../../src/tools/typesafeai-toggle.js";

const ROOT = process.cwd();
const SRC_PYTHON = path.join(ROOT, "src", "python");
const KEY = "apik_" + "u".repeat(40);

let home: string;

function credentialFile(): string {
  return path.join(home, ".config", "polyrepl", "credentials.json");
}

/** Create the credential through the REAL Python store (not a hand-written file). */
function setKeyWithPython(value: string): { status: number | null; stderr: string } {
  const script = [
    "import sys",
    `sys.path.insert(0, ${JSON.stringify(SRC_PYTHON)})`,
    `sys.path.insert(0, ${JSON.stringify(path.join(SRC_PYTHON, "helpers"))})`,
    "from helpers.credentials_store import set_key",
    `set_key(${JSON.stringify(value)})`,
  ].join("\n");
  const r = spawnSync("python3", ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, PYTHONDONTWRITEBYTECODE: "1" },
  });
  return { status: r.status, stderr: r.stderr ?? "" };
}

describe("Passo 4.7 — `/polyrepl typesafeai` UX contract", () => {
  let savedHome: string | undefined;
  let savedEnabled: string | undefined;
  let savedKey: string | undefined;

  beforeAll(() => {
    home = mkdtempSync(path.join(tmpdir(), "typesafeai-ux-"));
    savedHome = process.env.HOME;
    savedEnabled = process.env.POLYREPL_JEV_ALL;
    savedKey = process.env.TYPESAFE_API_KEY;
    process.env.HOME = home;
    delete process.env.TYPESAFE_API_KEY;
  });

  afterAll(() => {
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    if (savedEnabled === undefined) delete process.env.POLYREPL_JEV_ALL; else process.env.POLYREPL_JEV_ALL = savedEnabled;
    if (savedKey === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = savedKey;
    if (home && existsSync(home)) rmSync(home, { recursive: true, force: true });
  });

  it("walks the documented status transitions: off -> key saved -> off -> on", () => {
    // 1. user turns the integration off (kill switch) with no key configured
    const off = handleTypesafeaiSubcommand(["off"]);
    expect(off.handled).toBe(true);
    expect(off.enabled).toBe(false);

    const before = handleTypesafeaiSubcommand(["status"]);
    expect(before.enabled).toBe(false);
    expect(before.key_present).toBe(false);
    expect(before.source).toBe("none");

    // 2. the key is stored through the real Python credential store
    const stored = setKeyWithPython(KEY);
    expect(stored.status).toBe(0);
    expect(stored.stderr).toBe("");

    // ... and `status` now reports the key while still disabled
    const middle = handleTypesafeaiSubcommand(["status"]);
    expect(middle.enabled).toBe(false);
    expect(middle.key_present).toBe(true);
    expect(middle.source).toBe("credential-store");

    // 3. turning it back on must not require re-entering the key
    const on = handleTypesafeaiSubcommand(["on"]);
    expect(on.enabled).toBe(true);

    const after = handleTypesafeaiSubcommand(["status"]);
    expect(after.enabled).toBe(true);
    expect(after.key_present).toBe(true);
  });

  it("the stored key is protected on disk and matches what the handler reports", () => {
    const file = credentialFile();
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
    expect(parsed.TYPESAFE_API_KEY).toBe(KEY);
    // The handler agrees with the file it just read.
    expect(handleTypesafeaiSubcommand(["status"]).key_present).toBe(true);
  });

  it("status never echoes the key", () => {
    const status = handleTypesafeaiSubcommand(["status"]);
    expect(JSON.stringify(status)).not.toContain(KEY);
    expect(JSON.stringify(status)).not.toContain("apik_");
  });

  it("an exported key wins over the store, and is still never echoed", () => {
    process.env.TYPESAFE_API_KEY = "apik_" + "e".repeat(40);
    const status = handleTypesafeaiSubcommand(["status"]);
    expect(status.source).toBe("env");
    expect(status.key_present).toBe(true);
    expect(JSON.stringify(status)).not.toContain("apik_");
    delete process.env.TYPESAFE_API_KEY;
  });

  it("api-key without a TTY degrades instead of hanging or leaking through argv", () => {
    // No TTY in a test runner: getpass cannot prompt, so the handler must return a
    // result rather than hang. Whatever it returns, the key can never appear in it
    // because the key never travels through argv (the spawn passes only `-c script`).
    const result = handleTypesafeaiSubcommand(["api-key"]);
    expect(result.handled).toBe(true);
    expect(JSON.stringify(result)).not.toContain("apik_");
  });

  it("unknown subcommands are reported, never silently accepted", () => {
    const result = handleTypesafeaiSubcommand(["definitely-not-a-subcommand"]);
    expect(result.handled).toBe(false);
    expect(result.ok).toBe(false);
    expect(String(result.message)).toContain("unknown typesafeai subcommand");
  });
});
