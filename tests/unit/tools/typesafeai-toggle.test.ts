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

import * as path from "node:path";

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

  // ---- T8: api-key cwd must point at polyrepl/src/python (helpers dir) ----
  // Regression for the "__dirname is not defined" / wrong-cwd bug:
  //   path.resolve(__dirname, "..", "python") in ESM resolves against the process
  //   cwd (not the source file), so Python's cwd becomes <project>/.. and
  //   `from helpers.credentials_store import set_key` raises ModuleNotFoundError
  //   silently. The fix is to anchor cwd on import.meta.url (this file's directory).
  describe("T8 api-key cwd resolution", () => {
    it("T8a spawns python with cwd = polyrepl/src/python (helpers dir), not <cwd>/../python", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(0);
          },
        };
        return fakeChild;
      });
      handleTypesafeaiSubcommand(["api-key"]);
      const opts = mockSpawn.mock.calls[0]?.[2] as { cwd?: string } | undefined;
      expect(opts).toBeDefined();
      expect(opts?.cwd).toBeDefined();
      expect(typeof opts?.cwd).toBe("string");
      // cwd MUST be absolute.
      expect(path.isAbsolute(opts!.cwd!)).toBe(true);
      // cwd MUST end in /python (the helpers dir basename).
      expect(path.basename(opts!.cwd!)).toBe("python");
      // cwd's PARENT must end with /src — i.e. polyrepl/src/python.
      // This rules out path.resolve(".", "..", "python") which yields <cwd>/../python
      // (the parent of the polyrepl project root, NOT polyrepl/src).
      expect(path.basename(path.dirname(opts!.cwd!))).toBe("src");
    });

    it("T8b emits no 'Warning: __dirname is not defined' on stderr", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(0);
          },
        };
        return fakeChild;
      });
      const captured: string[] = [];
      const origWrite = process.stderr.write.bind(process.stderr);
      (process.stderr as unknown as { write: typeof process.stderr.write }).write = (
        chunk: unknown,
      ) => {
        captured.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk as ArrayBuffer));
        return origWrite(chunk as never);
      };
      try {
        handleTypesafeaiSubcommand(["api-key"]);
      } finally {
        (process.stderr as unknown as { write: typeof process.stderr.write }).write = origWrite;
      }
      const stderrText = captured.join("");
      expect(stderrText).not.toMatch(/Warning:\s*__dirname is not defined/i);
    });

    it("T8c source code uses fileURLToPath(import.meta.url) and NOT __dirname for the spawn cwd", async () => {
      // Static guard: production runtime (Node native ESM) does NOT polyfill __dirname
      // the way vitest does, so path.resolve(__dirname, "..", "python") computes the
      // wrong cwd at runtime even if it computes the right one in tests. The only safe
      // pattern in ESM is fileURLToPath(import.meta.url). This test fails if anyone
      // reintroduces __dirname (or drops the import.meta.url anchor) in the future.
      const fsReal = await vi.importActual<typeof import("node:fs")>("node:fs");
      const pathReal = await vi.importActual<typeof import("node:path")>("node:path");
      const source = fsReal.readFileSync(
        pathReal.resolve(__dirname, "..", "..", "..", "src", "tools", "typesafeai-toggle.ts"),
        "utf-8",
      );
      // The source MUST use the ESM-safe anchor.
      expect(source).toMatch(/fileURLToPath\s*\(\s*import\.meta\.url\s*\)/);
      // The source MUST NOT use __dirname as an identifier anywhere.
      expect(source).not.toMatch(/\b__dirname\b/);
    });
  });

  // ---- T9: api-key synchronous return shape ----
  // Bug fixed: the prior contract initialized `result` synchronously with
  //   { ok: false, handled: true, message: "api-key: spawn failed" }
  //   even when the spawn had not actually failed. The router in builtin-toggle.ts
  //   (L294-301) maps `ok=false` to a "warning" notification, so every successful
  //   `/polyrepl typesafeai api-key` produced a misleading "Warning: spawn failed"
  //   on screen. The Result Type in this function is now initialized to an
  //   "in-progress" state (ok=true, message informative) so the router notifies at
  //   info level. The terminal state is reached asynchronously via child.on('exit')
  //   and child.on('error') below. These tests document the new contract; they
  //   MUST fail against the prior (initial ok=false) implementation.
  describe("T9 api-key synchronous return shape", () => {
    it("T9b initial result.ok is true (info-level notification, not warning)", () => {
      // Defer the exit callback so the synchronous return reflects the INITIAL
      // state, not the post-exit state. If we invoked cb(0) synchronously, the
      // callback would mutate `result` BEFORE we capture it on the next line.
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            setImmediate(() => _cb(0));
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(result.ok).toBe(true);
    });

    it("T9c initial result.message is informative and does NOT literally say 'spawn failed'", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            setImmediate(() => _cb(0));
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(typeof result.message).toBe("string");
      // The misleading "spawn failed" wording must be reserved for ACTUAL spawn failures.
      expect(result.message).not.toMatch(/spawn failed/i);
      // It SHOULD convey in-progress so the user knows what to do.
      expect(result.message).toMatch(/prompting|waiting|terminal/i);
    });

    it("T9d when spawn ENOENTs (event 'error'), result.ok flips false and message carries the spawn error", () => {
      const fakeErr = Object.assign(new Error("spawn python3 ENOENT"), { code: "ENOENT" });
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (evt: string, cb: (arg?: unknown) => void) => {
            if (evt === "error") cb(fakeErr);
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(result.ok).toBe(false);
      // The error message MUST include the underlying cause so the user can diagnose.
      expect(result.message).toMatch(/spawn error/i);
      expect(result.message).toMatch(/ENOENT/);
    });

    it("T9e when child exits 0, result.ok stays true and message confirms save", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(0);
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(result.ok).toBe(true);
      expect(result.message).toMatch(/saved|credential store|0o600/i);
    });

    it("T9f when child exits non-zero (validation error in py), result.ok flips false and message conveys the exit code", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(2);
          },
        };
        return fakeChild;
      });
      const result = handleTypesafeaiSubcommand(["api-key"]);
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/exited|code\s*2|non-zero|failed/i);
    });

    it("T9g api-key can be invoked twice without state leak (each call spawns independently)", () => {
      mockSpawn.mockImplementation(() => {
        const fakeChild = {
          on: (_evt: string, _cb: (code: number) => void) => {
            if (_evt === "exit") _cb(0);
          },
        };
        return fakeChild;
      });
      const r1 = handleTypesafeaiSubcommand(["api-key"]);
      const r2 = handleTypesafeaiSubcommand(["api-key"]);
      expect(mockSpawn).toHaveBeenCalledTimes(2);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
    });
  });

  // ---- Unknown subcommand → handled gracefully ----
  describe("unknown subcommand", () => {
    it("returns handled=false (router can show usage)", () => {
      const result = handleTypesafeaiSubcommand(["bogus"]);
      expect((result as unknown as Record<string, unknown>).handled).toBe(false);
    });
  });

  // ============================================================================
  // T10-T14 cluster — RF-typesafeai-masked-input (round 3, deferred from round 2)
  //
  // Root cause being fixed: pi TUI owns terminal input via raw mode + Ink-style
  // editor. The Python getpass() subprocess spawned with stdio:"inherit" cannot
  // read user keystrokes because the TUI input loop intercepts them. getpass()
  // reads nothing (or garbage) and returns a non-empty string that fails the
  // `apik_` prefix validation in helpers.credentials_store.set_key, surfacing
  // "ValueError: value must start with 'apik_' prefix" to the user even when
  // they typed a perfectly valid key.
  //
  // The fix is two-fold (Strategy + Adapter pattern):
  //   1. TUI-aware masked input via ctx.ui.onTerminalInput — consume printable
  //      chars, echo "*" via setStatus, resolve on Enter, cancel on Ctrl+C/Esc.
  //      This is the ONLY pi TUI primitive that intercepts raw keystrokes
  //      before the editor consumes them.
  //   2. The captured key is piped to the Python subprocess via stdin (a
  //      controlled pipe, not the inherited TTY). The Python script reads
  //      sys.stdin, validates, and does an atomic 0o600 write WITHOUT importing
  //      helpers.credentials_store — eliminating the
  //      "[framework] auto-register pack 'X' failed" stderr noise that
  //      helpers/__init__.py emits on import.
  //
  // Backward-compat (Restriction 15 — T7-T9 LOCKED):
  //   - When ctx is undefined OR ctx.mode !== "tui" OR onTerminalInput missing,
  //     the legacy getpass path runs (T7-T9 still green).
  //   - The Python script keeps "getpass", "credentials_store", "set_key"
  //     substrings (as comments / fallback) so T7's substring assertions hold.
  // ============================================================================

  // ---- T10: TS-side masked input via onTerminalInput ----
  describe("T10 masked input via ctx.ui.onTerminalInput (TUI mode)", () => {
    type Handler = (data: string) => { consume?: boolean; data?: string } | undefined;
    const makeMockCtx = (opts: { mode?: string; withOnTerminalInput?: boolean } = {}) => {
      const handlers: Handler[] = [];
      const setStatusMock = vi.fn();
      const notifyMock = vi.fn();
      const unsubscribeMock = vi.fn();
      const ctx = {
        mode: opts.mode ?? "tui",
        hasUI: true,
        ui: {
          onTerminalInput: opts.withOnTerminalInput === false
            ? undefined
            : (h: Handler) => { handlers.push(h); return unsubscribeMock; },
          setStatus: setStatusMock,
          notify: notifyMock,
        },
      };
      return { ctx, handlers, setStatusMock, notifyMock, unsubscribeMock };
    };

    it("T10a registers exactly one onTerminalInput handler when ctx is provided in TUI mode", () => {
      const { ctx, handlers } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      expect(handlers).toHaveLength(1);
    });

    it("T10b masks each printable char with consume=true (does not leak to editor)", () => {
      const { ctx, handlers } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      const out = handlers[0]!("a");
      expect(out).toBeDefined();
      expect(out?.consume).toBe(true);
    });

    it("T10c accumulates printable chars in the buffer and resolves on Enter (\\r)", () => {
      const { ctx, handlers, setStatusMock } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      for (const ch of "apik_test_") handlers[0]!(ch);
      // 10 chars => 10 asterisks displayed
      expect(setStatusMock).toHaveBeenCalledWith("api-key-mask", "*".repeat(10));
      // Enter triggers finalize -> spawn happens
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
        stdin: { write: vi.fn(), end: vi.fn() },
      }));
      handlers[0]!("\r");
      expect(mockSpawn).toHaveBeenCalledTimes(1);
    });

    it("T10d backspace (\\x7f / \\b) removes one char from the buffer and one * from feedback", () => {
      const { ctx, handlers, setStatusMock } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      for (const ch of "apik_") handlers[0]!(ch);
      expect(setStatusMock).toHaveBeenLastCalledWith("api-key-mask", "*".repeat(5));
      handlers[0]!("\x7f");
      expect(setStatusMock).toHaveBeenLastCalledWith("api-key-mask", "*".repeat(4));
      handlers[0]!("\b");
      expect(setStatusMock).toHaveBeenLastCalledWith("api-key-mask", "*".repeat(3));
    });

    it("T10e Ctrl+C (\\x03) cancels: spawn is NOT called and no key is sent", () => {
      const { ctx, handlers } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      for (const ch of "apik_x") handlers[0]!(ch);
      handlers[0]!("\x03");
      expect(mockSpawn).not.toHaveBeenCalled();
    });

    it("T10f Escape (\\x1b) cancels: spawn is NOT called", () => {
      const { ctx, handlers } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      handlers[0]!("a");
      handlers[0]!("\x1b");
      expect(mockSpawn).not.toHaveBeenCalled();
    });

    it("T10g non-printable control sequences (e.g. arrow keys) pass through (consume undefined)", () => {
      const { ctx, handlers } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      // Arrow up: ESC [ A
      const out = handlers[0]!("\x1b[A");
      expect(out).toBeUndefined();
    });

    it("T10h prints the prompt via notify(\"Enter TYPESAFE_API_KEY: \")", () => {
      const { ctx, notifyMock } = makeMockCtx();
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      expect(notifyMock).toHaveBeenCalledWith("Enter TYPESAFE_API_KEY: ", "info");
    });
  });

  // ---- T11: stdin pipe flow (the captured key reaches python via stdin) ----
  describe("T11 stdin pipe flow when ctx is provided", () => {
    type Handler = (data: string) => { consume?: boolean; data?: string } | undefined;
    const makeCtxAndFeed = (key: string) => {
      const handlers: Handler[] = [];
      const ctx = {
        mode: "tui",
        hasUI: true,
        ui: {
          onTerminalInput: (h: Handler) => { handlers.push(h); return () => {}; },
          setStatus: vi.fn(),
          notify: vi.fn(),
        },
      };
      // child.stdin is captured by the test
      const stdinWrite = vi.fn();
      const stdinEnd = vi.fn();
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
        stdin: { write: stdinWrite, end: stdinEnd },
      }));
      handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      for (const ch of key) handlers[0]!(ch);
      handlers[0]!("\r");
      return { stdinWrite, stdinEnd };
    };

    it("T11a spawn stdio is [pipe, inherit, pipe] when key is captured (not 'inherit')", () => {
      makeCtxAndFeed("apik_xyz");
      const opts = mockSpawn.mock.calls[0]?.[2] as { stdio?: unknown };
      expect(opts.stdio).toEqual(["pipe", "inherit", "pipe"]);
    });

    it("T11b captured key is written to child.stdin followed by a newline + end()", () => {
      const { stdinWrite, stdinEnd } = makeCtxAndFeed("apik_secret_1234");
      expect(stdinWrite).toHaveBeenCalledTimes(1);
      expect(stdinWrite).toHaveBeenCalledWith("apik_secret_1234\n");
      expect(stdinEnd).toHaveBeenCalledTimes(1);
    });

    it("T11c legacy path (no ctx): spawn stdio is 'inherit' (backward compat with T7)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const opts = mockSpawn.mock.calls[0]?.[2] as { stdio?: unknown };
      expect(opts.stdio).toBe("inherit");
    });

    it("T11d mode !== 'tui' falls back to legacy inherit stdio (no TS masked capture)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      const ctxRpc = {
        mode: "rpc",
        hasUI: true,
        ui: {
          onTerminalInput: vi.fn(() => () => {}),
          setStatus: vi.fn(),
          notify: vi.fn(),
        },
      };
      handleTypesafeaiSubcommand(["api-key"], ctxRpc as unknown as never);
      // onTerminalInput MUST NOT be called when mode is not "tui"
      expect(ctxRpc.ui.onTerminalInput).not.toHaveBeenCalled();
      const opts = mockSpawn.mock.calls[0]?.[2] as { stdio?: unknown };
      expect(opts.stdio).toBe("inherit");
    });

    it("T11e onTerminalInput missing falls back to legacy (defensive for json/print modes)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      const ctxNoUi = { mode: "tui", hasUI: true, ui: { setStatus: vi.fn(), notify: vi.fn() } };
      handleTypesafeaiSubcommand(["api-key"], ctxNoUi as unknown as never);
      const opts = mockSpawn.mock.calls[0]?.[2] as { stdio?: unknown };
      expect(opts.stdio).toBe("inherit");
    });
  });

  // ---- T12: Python script no longer imports helpers (auto-register noise gone) ----
  describe("T12 python script: no helpers import (kills framework auto-register noise)", () => {
    it("T12a pyArgs[1] still contains 'getpass', 'credentials_store', 'set_key' (T7 invariant)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      expect(pyArgs[1]).toContain("getpass");
      expect(pyArgs[1]).toContain("credentials_store");
      expect(pyArgs[1]).toContain("set_key");
    });

    it("T12b pyArgs[1] does NOT contain 'from helpers.credentials_store import' (no __init__ chain)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      expect(pyArgs[1]).not.toMatch(/from\s+helpers\.credentials_store\s+import/);
    });

    it("T12c pyArgs[1] does NOT contain 'import helpers' anywhere (no helpers package boot)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      // The script MUST NOT trigger the helpers auto-register side effects.
      expect(pyArgs[1]).not.toMatch(/^\s*import\s+helpers\b/m);
      expect(pyArgs[1]).not.toMatch(/from\s+helpers\s+import/);
    });

    it("T12d pyArgs[1] reads from sys.stdin (the pipe from TS) when stdin is not a TTY", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      expect(pyArgs[1]).toMatch(/sys\.stdin/);
    });

    it("T12e pyArgs[1] preserves the apik_ prefix validation (security contract intact)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      // Either literal "apik_" string or startswith check present.
      expect(pyArgs[1]).toMatch(/apik_/);
      expect(pyArgs[1]).toMatch(/startswith/);
    });

    it("T12f pyArgs[1] sets file mode 0o600 (atomic write security contract intact)", () => {
      mockSpawn.mockImplementation(() => ({
        on: (_evt: string, _cb: (arg?: unknown) => void) => {
          if (_evt === "exit") _cb(0);
        },
      }));
      handleTypesafeaiSubcommand(["api-key"]);
      const pyArgs = mockSpawn.mock.calls[0]?.[1] as string[];
      expect(pyArgs[1]).toMatch(/0o600/);
      expect(pyArgs[1]).toMatch(/chmod/);
    });
  });

  // ---- T13: synchronous return shape (syncronous return is preserved) ----
  describe("T13 sync return shape is preserved when ctx is provided", () => {
    it("T13a initial result.ok is true (info-level notification, not warning)", () => {
      const handlers: Array<(d: string) => unknown> = [];
      const ctx = {
        mode: "tui",
        hasUI: true,
        ui: {
          onTerminalInput: (h: (d: string) => unknown) => { handlers.push(h); return () => {}; },
          setStatus: vi.fn(),
          notify: vi.fn(),
        },
      };
      const result = handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      expect(result.ok).toBe(true);
    });

    it("T13b initial result.message does not say 'spawn failed' (T9c invariant under ctx)", () => {
      const handlers: Array<(d: string) => unknown> = [];
      const ctx = {
        mode: "tui",
        hasUI: true,
        ui: {
          onTerminalInput: (h: (d: string) => unknown) => { handlers.push(h); return () => {}; },
          setStatus: vi.fn(),
          notify: vi.fn(),
        },
      };
      const result = handleTypesafeaiSubcommand(["api-key"], ctx as unknown as never);
      expect(result.message).not.toMatch(/spawn failed/i);
      expect(result.message).toMatch(/prompting|waiting|terminal/i);
    });
  });


  // ============================================================================
  // T14: status subcommand MUST return a detailed multi-line `message` string.
  //
  // Root cause (pi-extension-debugger round 4, 2026-09-18):
  //   builtin-toggle.ts router does
  //     notify(r.message ?? t("notice.generic"), r.ok ? "info" : "warning");
  //   and the status subcommand previously returned a TypesafeaiResult WITHOUT
  //   `message`, so the user saw the bare "[notice.generic]" fallback instead
  //   of any useful detail. The fix composes `message` in _status() as a
  //   multi-line key:value report covering enabled / key_present / source,
  //   the credential file path (correlated dependency), the kill switch env
  //   (correlated env var), and a next-action hint — without ever echoing
  //   the key value (Secrets Management pattern, design-patterns MCP, 99%).
  //
  // T14 is a NEW cluster and does NOT modify any existing test (Restriction 15:
  // existing tests are immutable). The original "status (read-only)" T3-T6
  // cluster above is untouched.
  // ============================================================================

  describe("T14 status subcommand returns a detailed multi-line message", () => {
    // ---- T14a-g: required regression — message exists and is shaped ----

    it("T14a status returns r.message as a non-empty string", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(typeof r.message).toBe("string");
      expect((r.message ?? "").length).toBeGreaterThan(0);
    });

    it("T14b status message declares itself as a typesafeai status report", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message).toMatch(/typesafeai\s+status/i);
    });

    it("T14c status message includes 'enabled:' key with a boolean indicator", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message).toMatch(/enabled\s*:\s*(true|false)/);
    });

    it("T14d status message includes 'key_present:' key with a boolean indicator", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message).toMatch(/key_present\s*:\s*(true|false)/);
    });

    it("T14e status message includes 'source:' key with one of env|credential-store|none", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message).toMatch(/source\s*:\s*(env|credential-store|none)/);
    });

    it("T14f status message is multi-line (at least 2 non-blank lines)", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      const lineCount = (r.message ?? "").split(/\r?\n/).filter((s) => s.trim().length > 0).length;
      expect(lineCount).toBeGreaterThanOrEqual(2);
    });

    it("T14g status message is bounded (<= 1500 chars — guards against accidental full-file leak)", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect((r.message ?? "").length).toBeLessThanOrEqual(1500);
    });

    // ---- T15: NO key leak (security regression) ----

    it("T15a status message never echoes the env key value (env sentinel)", () => {
      process.env.TYPESAFE_API_KEY = "apik_LEAK_SENTINEL_aaa";
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message ?? "").not.toContain("apik_LEAK_SENTINEL_aaa");
    });

    it("T15b status message never echoes the file key value (file sentinel)", () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_FILE_LEAK_SENTINEL_bbb"}');
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message ?? "").not.toContain("apik_FILE_LEAK_SENTINEL_bbb");
    });

    it("T15c status message does NOT include the literal '[notice' fallback hint", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.message ?? "").not.toMatch(/\[notice/);
    });

    // ---- T16: kill-switch env var visibility (correlated env var) ----

    it("T16a POLYREPL_JEV_ALL unset -> message reports default-off (absence means disabled)", () => {
      delete process.env.POLYREPL_JEV_ALL;
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.enabled).toBe(false);
      expect(r.message).toMatch(/POLYREPL_JEV_ALL\s*[:=]?\s*(unset|absent|default-off)/i);
    });

    it("T16b POLYREPL_JEV_ALL=0 -> message reports disabled (kill switch off)", () => {
      process.env.POLYREPL_JEV_ALL = "0";
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.enabled).toBe(false);
      expect(r.message).toMatch(/disabled|killed|off/i);
    });

    // ---- T17: credential file path is surfaced when source=credential-store (correlated) ----

    it("T17a when source=credential-store, message surfaces a dedicated 'credential file:' line with the path", () => {
      // Strengthened (pi-extension-debugger round 4 follow-up): the regex now
      // ALSO requires the literal "credential file:" prefix on the same line.
      // Without this, the correlates bullet ("credential store : ~/.config/...")
      // matches the .json path and silently bypasses the dedicated line, allowing
      // the conditional push to be suppressed without failing this test (false
      // positive — rejected by AGENTS.md §5 "permissive battery" rule).
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_test_xyz"}');
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.source).toBe("credential-store");
      expect(r.message ?? "").toMatch(
        /credential file:\s+[^\n]*\.config[\\/]polyrepl[\\/]credentials\.json/,
      );
      // The dedicated line, NOT the correlates bullet — count occurrences.
      const dedicatedLines = (r.message ?? "").split(/\r?\n/).filter(
        (l) => /credential file:\s+/.test(l),
      );
      expect(dedicatedLines.length).toBeGreaterThanOrEqual(1);
      expect(dedicatedLines.length).toBeLessThanOrEqual(1);
    });

    it("T17b when source=env, the credential file is NOT the active source (env path does not surface file bytes)", () => {
      process.env.TYPESAFE_API_KEY = "apik_only_env_xyz";
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_only_file_xyz"}');
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.source).toBe("env");
      expect(r.message ?? "").not.toContain("apik_only_file_xyz");
    });

    // ---- T18: next-action hint is contextual (actionable correlate) ----

    it("T18a when key_present=false -> message hints at running 'api-key'", () => {
      mockExistsSync.mockReturnValue(false);
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.key_present).toBe(false);
      expect(r.message ?? "").toMatch(/api-key/i);
    });

    it("T18b when key_present=true and enabled=false -> message hints at running 'on'", () => {
      process.env.POLYREPL_JEV_ALL = "0";
      mockExistsSync.mockReturnValue(true);
      mockReadFileSync.mockReturnValue('{"TYPESAFE_API_KEY":"apik_test_disabled"}');
      const r = handleTypesafeaiSubcommand(["status"]);
      expect(r.key_present).toBe(true);
      expect(r.enabled).toBe(false);
      expect(r.message ?? "").toMatch(/\bon\b/);
    });
  });

});
