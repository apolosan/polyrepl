// tests/unit/polyrepl-strict-hint-authority.test.ts
//
// RF-184 (strict revision, 2026-08-31): persisted hint in
// .agent/polyrepl-state.json is the SOLE source of truth for backend
// routing. Agents and sub-agents MUST NOT execute Lua when the
// persisted hint is Python (and vice-versa). The per-call `language`
// parameter is REMOVED from the schema; if a legacy caller still
// passes it, it is silently ignored. The slash command
// `/polyrepl <lang> on|off` (via `repl-toggle.ts`) is the SOLE writer
// of the hint file. The in-memory cache mirrors the file (RF-CACHE).
//
// Every test below MUST fail under the old design
// (`explicit ?? (hinted ?? DEFAULT_REPL)`) and pass under the new
// design (`hinted ?? DEFAULT_REPL` plus schema cleanup).
//
// Traceability (each test is named RF-184.strict.N.M):
//   .1 schema          - no `language` parameter, only `code` + `timeout_ms`
//   .2 routing         - hint=python defeats any `language:"lua"` arg
//   .3 routing         - hint=lua defeats any `language:"python"` arg
//   .4 fresh state     - no hint + `language:"lua"` still falls to DEFAULT_REPL
//   .5 fresh state     - no hint + `language:"python"` falls to DEFAULT_REPL
//   .6 fresh state     - no hint + no arg falls to DEFAULT_REPL (sanity)
//   .7 persistence     - execute() never mutates an existing hint file
//   .8 bootstrap       - execute() bootstraps the hint to DEFAULT_REPL only
//   .9 details         - result.details.polyreplLanguage mirrors routing
//  .10 cross-cwd       - per-cwd cache boundary holds under any arg
//  .11 compatibility   - legacy caller passing `language` does not throw
//  .12 sensitivity     - mutants that re-add the override path are killed

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  polyreplTool,
  rememberLanguage,
  resetLiveLanguageForTests,
} from "../../src/tools/polyrepl.js";
import { luareplTool } from "../../src/tools/luarepl.js";
import { pyreplTool } from "../../src/tools/pyrepl.js";
import { shellreplTool } from "../../src/tools/shellrepl.js";
import { jsreplTool } from "../../src/tools/jsrepl.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";

/**
 * RF-NARR-REG (§5.5): the no-hint default is now `js` on every platform (the
 * shipped profile). These tests assert the NEW contract dynamically so they stay
 * correct if the default changes again.
 */
const DELEGATE_BY_LANG = {
  lua: luareplTool,
  python: pyreplTool,
  shell: shellreplTool,
  js: jsreplTool,
} as const;
const DEFAULT_DELEGATE = DELEGATE_BY_LANG[DEFAULT_REPL as keyof typeof DELEGATE_BY_LANG];

let tmpDir: string;
let originalCwd: string;

function freshTmp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

beforeEach(() => {
  tmpDir = freshTmp("polyrepl-strict-");
  // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
  useReplScriptMode(tmpDir);
  originalCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLanguageForTests();
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLanguageForTests();
  vi.restoreAllMocks();
});

// ============================================================================
// RF-184.strict.1: schema excludes the per-call language property
// ============================================================================

describe("RF-184.strict.1: schema excludes the per-call language property", () => {
  it("RF-184.strict.1.1: parameters.properties does NOT contain `language`", () => {
    const schema = polyreplTool.parameters as { properties?: Record<string, unknown> };
    expect(schema.properties, "parameters.properties MUST exist").toBeDefined();
    expect(
      "language" in (schema.properties ?? {}),
      "per-call `language` MUST NOT be in the schema (RF-184 strict)",
    ).toBe(false);
  });

  // Amended 2026-11-19 (Restriction 15 gate a: owner chose the `memory_query` tool parameter, RF-MEM-11).
  it("RF-184.strict.1.2: only `code`, `memory_query` and `timeout_ms` are exposed as tool arguments", () => {
    const schema = polyreplTool.parameters as { properties?: Record<string, unknown> };
    const keys = Object.keys(schema.properties ?? {}).sort();
    expect(keys, "the schema MUST expose exactly `code`, `memory_query` and `timeout_ms`").toEqual([
      "code",
      "memory_query",
      "timeout_ms",
    ]);
  });
});

// ============================================================================
// RF-184.strict.2 + RF-184.strict.3: hinted routing wins over any per-call language arg
// ============================================================================

describe("RF-184.strict: routing ignores per-call `language` when a hint exists", () => {
  it("RF-184.strict.2.1: hint=python + language:'lua' -> routes to Python (pyreplTool), NOT Lua", async () => {
    rememberLanguage("python", tmpDir);
    const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);
    const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect(pySpy, "Python MUST be called when hint=python").toHaveBeenCalledTimes(1);
    expect(luaSpy, "Lua MUST NOT be called when hint=python, even if `language:'lua'` was passed").not.toHaveBeenCalled();
  });

  it("RF-184.strict.3.1: hint=lua + language:'python' -> routes to Lua (luareplTool), NOT Python", async () => {
    rememberLanguage("lua", tmpDir);
    const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);
    const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "python" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect(luaSpy, "Lua MUST be called when hint=lua").toHaveBeenCalledTimes(1);
    expect(pySpy, "Python MUST NOT be called when hint=lua, even if `language:'python'` was passed").not.toHaveBeenCalled();
  });

  it("RF-184.strict.2.2 (sweep): 10 successive calls with hint=python + language:'lua' all route to Python", async () => {
    rememberLanguage("python", tmpDir);
    const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);
    const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    for (let i = 0; i < 10; i++) {
      await polyreplTool.execute(
        `sweep-${i}`,
        { code: `x_${i}`, language: "lua" } as never,
        undefined,
        undefined,
        { cwd: tmpDir },
      );
    }

    expect(pySpy, "all 10 calls MUST route to Python").toHaveBeenCalledTimes(10);
    expect(luaSpy, "Lua MUST NOT be called even once across the 10-call sweep").not.toHaveBeenCalled();
  });
});

// ============================================================================
// RF-184.strict.4 + RF-184.strict.5 + RF-184.strict.6: fresh state defaults to DEFAULT_REPL
// ============================================================================

describe("RF-184.strict: fresh state (no hint) ALWAYS defaults to DEFAULT_REPL, regardless of any `language` arg", () => {
  it("RF-184.strict.4.1: no hint + language:'lua' -> routes to DEFAULT_REPL (DEFAULT_REPL wins, NOT the caller's arg)", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);
    // When DEFAULT_REPL is lua the delegate IS luareplTool: reuse its spy instead of re-spying.
    const luaSpy = DEFAULT_REPL === "lua" ? defaultSpy : vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    const result = await polyreplTool.execute(
      "test-id",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect((result.details as { polyreplLanguage?: string }).polyreplLanguage).toBe(DEFAULT_REPL);
    expect(defaultSpy, "DEFAULT_REPL MUST win on fresh state").toHaveBeenCalledTimes(1);
    if (DEFAULT_REPL !== "lua") {
      expect(luaSpy, "Lua MUST NOT be called when no hint exists, regardless of arg").not.toHaveBeenCalled();
    }
  });

  it("RF-184.strict.5.1: no hint + language:'python' -> routes to DEFAULT_REPL (the arg is ignored)", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);
    const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);

    const result = await polyreplTool.execute(
      "test-id",
      { code: "x", language: "python" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect((result.details as { polyreplLanguage?: string }).polyreplLanguage).toBe(DEFAULT_REPL);
    expect(defaultSpy, "DEFAULT_REPL MUST win on fresh state").toHaveBeenCalledTimes(1);
    if (DEFAULT_REPL !== "python") {
      expect(pySpy, "Python MUST NOT be called when no hint exists and DEFAULT_REPL is not python").not.toHaveBeenCalled();
    }
  });

  it("RF-184.strict.6.1: no hint + no language arg -> routes to DEFAULT_REPL (DEFAULT_REPL bootstrap)", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);

    const result = await polyreplTool.execute(
      "test-id",
      { code: "x" },
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect((result.details as { polyreplLanguage?: string }).polyreplLanguage).toBe(DEFAULT_REPL);
    expect(defaultSpy, "DEFAULT_REPL MUST win on the very first call").toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// RF-184.strict.7: execute() NEVER mutates an existing persisted hint file
// ============================================================================

describe("RF-184.strict.7: execute() is read-only with respect to an existing hint file", () => {
  it("RF-184.strict.7.1: hint=python + language:'lua' -> file content stays at 'python'", async () => {
    rememberLanguage("python", tmpDir);
    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    expect(fs.existsSync(statePath), "hint file MUST exist after rememberLanguage").toBe(true);

    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);
    vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(
      onDisk.__polyrepl_last_used_language__,
      "execute() MUST NOT mutate the file when a hint already exists",
    ).toBe("python");
  });

  it("RF-184.strict.7.2: hint=lua + language:'python' -> file content stays at 'lua'", async () => {
    rememberLanguage("lua", tmpDir);
    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");

    vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);
    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "python" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(onDisk.__polyrepl_last_used_language__).toBe("lua");
  });
});

// ============================================================================
// RF-184.strict.8: fresh-state bootstrap always writes DEFAULT_REPL
// ============================================================================

describe("RF-184.strict.8: fresh-state bootstrap ALWAYS writes DEFAULT_REPL, NEVER the caller's arg", () => {
  it("RF-184.strict.8.1: no hint + language:'lua' -> bootstrap file says DEFAULT_REPL (NOT 'lua')", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    expect(fs.existsSync(statePath), "bootstrap MUST create the file").toBe(true);
    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(
      onDisk.__polyrepl_last_used_language__,
      "bootstrap MUST write DEFAULT_REPL, NOT the caller's language arg",
    ).toBe(DEFAULT_REPL);
    expect(defaultSpy).toHaveBeenCalledTimes(1);
  });

  it("RF-184.strict.8.2: no hint + language:'python' -> bootstrap file says DEFAULT_REPL (consistency)", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x", language: "python" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(onDisk.__polyrepl_last_used_language__).toBe(DEFAULT_REPL);
    expect(defaultSpy).toHaveBeenCalledTimes(1);
  });

  it("RF-184.strict.8.3: no hint + no language arg -> bootstrap file says DEFAULT_REPL (sanity)", async () => {
    const defaultSpy = vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);

    await polyreplTool.execute(
      "test-id",
      { code: "x" },
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(onDisk.__polyrepl_last_used_language__).toBe(DEFAULT_REPL);
    expect(defaultSpy).toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// RF-184.strict.9: result.details.polyreplLanguage mirrors the routing decision
// ============================================================================

describe("RF-184.strict.9: result.details.polyreplLanguage reflects routing, NEVER the caller's arg", () => {
  it("RF-184.strict.9.1: hint=python + language:'lua' -> details.polyreplLanguage === 'python'", async () => {
    rememberLanguage("python", tmpDir);
    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);

    const result = await polyreplTool.execute(
      "test-id",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect(
      (result.details as { polyreplLanguage?: string }).polyreplLanguage,
      "details.polyreplLanguage MUST mirror the routing decision (hint wins)",
    ).toBe("python");
  });

  it("RF-184.strict.9.2: hint=lua + language:'python' -> details.polyreplLanguage === 'lua'", async () => {
    rememberLanguage("lua", tmpDir);
    vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    const result = await polyreplTool.execute(
      "test-id",
      { code: "x", language: "python" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect(
      (result.details as { polyreplLanguage?: string }).polyreplLanguage,
    ).toBe("lua");
  });
});

// ============================================================================
// RF-184.strict.10: per-cwd cache boundary holds under any `language` arg
// ============================================================================

describe("RF-184.strict.10: per-cwd cache boundary - explicit `language` cannot leak across projects", () => {
  it("RF-184.strict.10.1: cwd A=lua, cwd B=python; each call in its own cwd obeys that cwd's hint", async () => {
    const tmpDirA = freshTmp("polyrepl-strict-A-");
    const tmpDirB = freshTmp("polyrepl-strict-B-");
    try {
      rememberLanguage("lua", tmpDirA);
      rememberLanguage("python", tmpDirB);

      const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
        content: [{ type: "text", text: "lua" }],
        details: {},
      } as never);
      const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
        content: [{ type: "text", text: "py" }],
        details: {},
      } as never);

      await polyreplTool.execute(
        "A-id",
        { code: "x", language: "python" } as never,
        undefined,
        undefined,
        { cwd: tmpDirA },
      );

      await polyreplTool.execute(
        "B-id",
        { code: "y", language: "lua" } as never,
        undefined,
        undefined,
        { cwd: tmpDirB },
      );

      expect(luaSpy, "cwd A's Lua MUST be called").toHaveBeenCalledTimes(1);
      expect(pySpy, "cwd B's Python MUST be called").toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(tmpDirA, { recursive: true, force: true });
      fs.rmSync(tmpDirB, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// RF-184.strict.11: legacy callers passing `language` do not crash
// ============================================================================

describe("RF-184.strict.11: legacy callers passing `language` resolve cleanly (silent ignore)", () => {
  it("RF-184.strict.11.1: hint=python + language:'lua' resolves without throwing", async () => {
    rememberLanguage("python", tmpDir);
    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py-ok" }],
      details: {},
    } as never);

    await expect(
      polyreplTool.execute(
        "test-id",
        { code: "print('ok')", language: "lua" } as never,
        undefined,
        undefined,
        { cwd: tmpDir },
      ),
    ).resolves.toBeDefined();
  });

  it("RF-184.strict.11.2: hint=lua + language:'python' resolves without throwing", async () => {
    rememberLanguage("lua", tmpDir);
    vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua-ok" }],
      details: {},
    } as never);

    await expect(
      polyreplTool.execute(
        "test-id",
        { code: "print('ok')", language: "python" } as never,
        undefined,
        undefined,
        { cwd: tmpDir },
      ),
    ).resolves.toBeDefined();
  });
});

// ============================================================================
// RF-184.strict.12: sensitivity - mutants that re-enable the override FAIL
// ============================================================================

describe("RF-184.strict.12: sensitivity tests - these MUST kill any mutant that re-adds the override path", () => {
  it("RF-184.strict.12.1: under OLD design `explicit ?? (hinted ?? DEFAULT_REPL)`, this assertion would FAIL - locking the new contract", async () => {
    rememberLanguage("python", tmpDir);
    const pySpy = vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);
    const luaSpy = vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "mutant-1",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    expect(pySpy).toHaveBeenCalledTimes(1);
    expect(luaSpy, "old-design override path MUST be dead (mutant killer)").not.toHaveBeenCalled();
  });

  it("RF-184.strict.12.2: under OLD design that wrote the explicit language, the file would be poisoned to 'lua' - the new design refuses", async () => {
    rememberLanguage("python", tmpDir);
    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");

    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py" }],
      details: {},
    } as never);

    await polyreplTool.execute(
      "mutant-2",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(
      onDisk.__polyrepl_last_used_language__,
      "execute() MUST NOT write the caller's language arg into the hint file",
    ).toBe("python");
  });

  it("RF-184.strict.12.3: under OLD design that wrote `language` (which incorporated explicit) on bootstrap, the file would be 'lua' - the new design refuses", async () => {
    vi.spyOn(DEFAULT_DELEGATE, "execute").mockResolvedValue({
      content: [{ type: "text", text: "default" }],
      details: { polyreplLanguage: DEFAULT_REPL },
    } as never);

    await polyreplTool.execute(
      "mutant-3",
      { code: "x", language: "lua" } as never,
      undefined,
      undefined,
      { cwd: tmpDir },
    );

    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
    expect(
      onDisk.__polyrepl_last_used_language__,
      "bootstrap MUST write DEFAULT_REPL, not the caller's 'lua'",
    ).toBe(DEFAULT_REPL);
  });
});
