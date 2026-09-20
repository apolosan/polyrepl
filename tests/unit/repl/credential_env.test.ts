/**
 * tests/unit/repl/credential_env.test.ts
 *
 * RF-typesafeai-credential-ts: TS-side mirror of helpers/credentials_store.load_into_env().
 *
 * Bug being fixed (pi_debug_typesafeai_round4_session):
 *   process.env.TYPESAFE_API_KEY was only populated by helpers/credentials_store.load_into_env()
 *   INSIDE the Python kernel process. The TS host (reflection.ts, reflection_jev_gate.ts,
 *   jev_pre_router.ts, jev_rerank.ts, citation_check.ts, etc.) read process.env.TYPESAFE_API_KEY
 *   directly, so the credential stored via `/polyrepl typesafeai api-key` was invisible to the
 *   TS-side Jev entry points (symptom: "(Jev provider not configured)" even when the file is
 *   present and valid).
 *
 * The fix:
 *   src/repl/credential_env.ts exposes loadIntoEnv() that mirrors the Python helper
 *   (same env-key, same file path, same setdefault semantics, same 0o600 refusal).
 *
 * Battery (T1-T10):
 *   T1.  file missing                  → { loaded: false, reason: "file_missing" }
 *   T2.  file valid                    → seeds process.env.TYPESAFE_API_KEY
 *   T3.  env already set               → env value preserved (setdefault semantics)
 *   T4.  file mode 0o644               → refused (group/other bit set, security posture)
 *   T5.  invalid JSON                  → no env change, reason: "invalid_json"
 *   T6.  HOME env unset (uses os.homedir fallback or reason: "no_home")  → no throw
 *   T7.  idempotent                    → calling twice does not clobber env
 *   T8.  empty file                    → reason: "invalid_json"
 *   T9.  JSON without TYPESAFE_API_KEY → reason: "no_key_field"
 *   T10. JSON with non-string key     → reason: "no_key_field"
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  loadIntoEnv,
  resetCredentialEnvForTests,
} from "../../../src/repl/credential_env.js";

let tempHome: string;
let credDir: string;
let credFile: string;
const ENV_KEY = "TYPESAFE_API_KEY";

function writeCredFile(content: string, mode: number = 0o600): void {
  fs.mkdirSync(credDir, { recursive: true });
  fs.writeFileSync(credFile, content, { encoding: "utf-8", mode });
}

beforeEach(() => {
  tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "cred-env-test-"));
  credDir = path.join(tempHome, ".config", "polyrepl");
  credFile = path.join(credDir, "credentials.json");
  process.env.HOME = tempHome;
  delete process.env[ENV_KEY];
  resetCredentialEnvForTests();
});

afterEach(() => {
  delete process.env[ENV_KEY];
  // Don't restore HOME — the test runner relies on its own HOME value
  fs.rmSync(tempHome, { recursive: true, force: true });
});

describe("RF-typesafeai-credential-ts — loadIntoEnv (TS-side mirror of Python load_into_env)", () => {
  it("T1: file missing → returns { loaded: false, reason: 'file_missing' }, env unchanged", () => {
    delete process.env[ENV_KEY];
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("file_missing");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T2: valid file → seeds process.env.TYPESAFE_API_KEY, returns { loaded: true, source: 'credential-store' }", () => {
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_test_aaaa" }));
    const r = loadIntoEnv();
    expect(r.loaded).toBe(true);
    expect(r.source).toBe("credential-store");
    expect(process.env[ENV_KEY]).toBe("apik_test_aaaa");
  });

  it("T3: env already set → env value preserved (setdefault semantics)", () => {
    process.env[ENV_KEY] = "apik_pre_existing";
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_from_file" }));
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("env_already_set");
    expect(process.env[ENV_KEY]).toBe("apik_pre_existing");
  });

  it("T4: file mode 0o644 → refused (security: group/other bit set), env unchanged", () => {
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_test_bbbb" }), 0o644);
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("insecure_mode");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T5: invalid JSON → no env change, reason: 'invalid_json'", () => {
    writeCredFile("{ not valid json }");
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("invalid_json");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T6: HOME env unset AND no os.homedir fallback works → reason: 'no_home' (no throw)", () => {
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_test_cccc" }));
    const saved = process.env.HOME;
    delete process.env.HOME;
    // Inject a stub homedirFn returning "" to force the no-home branch
    // (no need to monkey-patch the non-configurable os.homedir).
    const r = loadIntoEnv(() => "");
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("no_home");
    expect(process.env[ENV_KEY]).toBeUndefined();
    if (saved !== undefined) process.env.HOME = saved;
  });

  it("T7: idempotent — calling loadIntoEnv() twice does not change the env after first load", () => {
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_idem_test" }));
    const r1 = loadIntoEnv();
    expect(r1.loaded).toBe(true);
    expect(process.env[ENV_KEY]).toBe("apik_idem_test");
    // Overwrite file with a different value
    writeCredFile(JSON.stringify({ [ENV_KEY]: "apik_idem_changed" }));
    const r2 = loadIntoEnv();
    expect(r2.loaded).toBe(false);
    expect(r2.reason).toBe("env_already_set");
    expect(process.env[ENV_KEY]).toBe("apik_idem_test");
  });

  it("T8: empty file → reason: 'invalid_json'", () => {
    writeCredFile("");
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("invalid_json");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T9: JSON without TYPESAFE_API_KEY field → reason: 'no_key_field'", () => {
    writeCredFile(JSON.stringify({ other_key: "value" }));
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("no_key_field");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T10: JSON with non-string TYPESAFE_API_KEY (number) → reason: 'no_key_field'", () => {
    writeCredFile(JSON.stringify({ [ENV_KEY]: 12345 }));
    const r = loadIntoEnv();
    expect(r.loaded).toBe(false);
    expect(r.reason).toBe("no_key_field");
    expect(process.env[ENV_KEY]).toBeUndefined();
  });

  it("T11 (extra): apik_ prefix is NOT validated by the TS loader — Python side enforces it on write", () => {
    // The TS loader mirrors Python load_into_env() which intentionally does NOT
    // validate the prefix (only set_key() does). This test locks the contract
    // so we do not over-engineer: the loader accepts any non-empty string.
    writeCredFile(JSON.stringify({ [ENV_KEY]: "no_prefix_value" }));
    const r = loadIntoEnv();
    expect(r.loaded).toBe(true);
    expect(process.env[ENV_KEY]).toBe("no_prefix_value");
  });
});
