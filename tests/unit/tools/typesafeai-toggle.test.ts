// tests/unit/tools/typesafeai-toggle.test.ts
//
// TDD battery for src/tools/typesafeai-toggle.ts (Plan §6 Passo 0.0c, sub-task 3/3).
//
// Jev guidance (request req_01a0b23d12257c9aae1c038bfbcf3232):
//   - architecture_score: 1.78/3 (acceptable; harden i18n + fail-closed later)
//   - api_key_input_method: M3_subprocess_getpass (87% confidence)
//   - subprocess_required: YES (noul 0.69) — spawn Python to use getpass + credentials_store
//
// Standard set (6 tests):
//   T1. on_sets_process_env_to_1
//   T2. off_sets_process_env_to_0
//   T3. status_with_no_file_returns_key_present_false_source_none
//   T4. status_with_env_var_only_returns_source_env
//   T5. status_with_file_only_returns_source_credential_store
//   T6. status_with_both_returns_source_env_wins
//   T7. api_key_subcommand_invokes_python_subprocess (smoke; spawn mocked)

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

// Mock t() i18n (keys may not exist in catalog yet — TODO add to catalog)
vi.mock("../../../src/i18n/index.js", () => ({
  t: (_key: string, fallback?: string) => fallback ?? _key,
  recallLocale: () => "en-us",
}));

// Mock node:fs for status tests
const mockExistsSync = vi.fn();
const mockReadFileSync = vi.fn();
vi.mock("node:fs", () => ({
  existsSync: (...a: unknown[]) => mockExistsSync(...a),
  readFileSync: (...a: unknown[]) => mockReadFileSync(...a),
  writeFileSync: vi.fn(),
  chmodSync: vi.fn(),
}));

// Mock child_process for api-key tests
const mockSpawn = vi.fn();
vi.mock("node:child_process", () => ({
  spawn: (...a: unknown[]) => mockSpawn(...a),
}));

import {
  handleTypesafeaiSubcommand,
  TYPESAFE_SUBDOMAIN,
} from "../../../src/tools/typesafeai-toggle.js";

describe(`${TYPESAFE_SUBDOMAIN} subcommand (Plan Passo 0.0c, sub-task 3/3)`, () => {
  let savedEnv: string | undefined;

  beforeEach(() => {
    savedEnv = process.env.POLYREPL_JEV_ALL;
    delete process.env.POLYREPL_JEV_ALL;
    delete process.env.TYPESAFE_API_KEY;
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (savedEnv === undefined) delete process.env.POLYREPL_JEV_ALL;
    else process.env.POLYREPL_JEV_ALL = savedEnv;
  });

  // ---- T1: on → POLYREPL_JEV_ALL=1 ----
  describe("T1 on", () => {
    it("sets process.env.POLYREPL_JEV_ALL to '1'", () => {
      handleTypesafeaiSubcommand(["on"]);
      expect(process.env.POLYREPL_JEV_ALL).toBe("1");
    });
    it("does not touch TYPESAFE_API_KEY env var", () => {
      process.env.TYPESAFE_API_KEY = "apik_pre_existing_aaaa";
      handleTypesafeaiSubcommand(["on"]);
      expect(process.env.TYPESAFE_API_KEY).toBe("apik_pre_existing_aaaa");
    });
  });

  // ---- T2: off → POLYREPL_JEV_ALL=0 ----
  describe("T2 off", () => {
    it("sets process.env.POLYREPL_JEV_ALL to '0'", () => {
      handleTypesafeaiSubcommand(["off"]);
      expect(process.env.POLYREPL_JEV_ALL).toBe("0");
    });
    it("is idempotent — calling off twice keeps env var at '0'", () => {
      handleTypesafeaiSubcommand(["off"]);
      handleTypesafeaiSubcommand(["off"]);
      expect(process.env.POLYREPL_JEV_ALL).toBe("0");
    });
  });

  // ---- T3/T4/T5/T6: status ----
  describe("status (read-only)", () => {
    it("T3 status with no file + no env returns key_present=false source=none", () => {
      mockExistsSync.mockReturnValue(false);
      const result = handleTypesafeaiSubcommand(["status"]);
      expect(result.key_present).toBe(false);
      expect(result.source).toBe("none");
    });

    it("T4 status with env var only returns source=env", () => {
      process.env.TYPESAFE_API_KEY = "apik_only_env_bbbb";
      mockExistsSync.mockReturnValue(false);
      const result = handleTypesafeaiSubcommand(["status"]);
      expect(result).toMatchObject({
        key_present: true,
        source: "env",
      });
    });

    it("T5 status with file only returns source=credential-store", () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_only_file_cccc"}');
      const result = handleTypesafeaiSubcommand(["status"]);
      expect(result).toMatchObject({
        key_present: true,
        source: "credential-store",
      });
      // critical: result.key_value must NOT exist (no key leak)
      expect((result as unknown as Record<string, unknown>).key_value).toBeUndefined();
    });

    it("T6 status with both env+file returns source=env (env wins)", () => {
      process.env.TYPESAFE_API_KEY = "apik_env_eeee";
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_file_ffff"}');
      const result = handleTypesafeaiSubcommand(["status"]);
      expect(result).toMatchObject({
        key_present: true,
        source: "env",
      });
    });
  });

  // ---- T7: api-key invokes Python subprocess ----
  describe("T7 api-key", () => {
    it("spawns python subprocess with -c and credentials_store.set_key", () => {
      // Mock spawn to return a fake child process that immediately exits 0
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(0);
          },
        };
        return fakeChild;
      });
      // Should not throw + should call spawn exactly once
      expect(() => handleTypesafeaiSubcommand(["api-key"])).not.toThrow();
      expect(mockSpawn).toHaveBeenCalledTimes(1);
      const [bin, args] = mockSpawn.mock.calls[0] ?? [];
      expect(typeof bin).toBe("string");  // python bin path
      expect(Array.isArray(args)).toBe(true);
      const pyArgs = args as string[];
      expect(pyArgs[0]).toBe("-c");
      expect(pyArgs[1]).toContain("getpass");     // uses getpass
      expect(pyArgs[1]).toContain("credentials_store");
      expect(pyArgs[1]).toContain("set_key");     // calls set_key
    });

    it("api-key failure surfaces error (does not silently swallow)", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (evt: string, cb: (code: number) => void) => {
            if (evt === "exit") cb(1);  // non-zero = failure
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(result).toMatchObject({ ok: false });
    });
  });

  // ---- Unknown subcommand → handled gracefully ----
  describe("unknown subcommand", () => {
    it("returns handled=false (router can show usage)", () => {
      const result = handleTypesafeaiSubcommand(["bogus"]);
      expect((result as unknown as Record<string, unknown>).handled).toBe(false);
    });
  });
});
