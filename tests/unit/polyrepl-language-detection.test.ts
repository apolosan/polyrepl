// tests/unit/polyrepl-language-detection.test.ts
//
// RF-99 / RF-99.detect: detectLanguage() routes a script to the correct backend
// based on its syntax. The hint is just a default for AMBIGUOUS scripts — strong
// Python or Lua markers MUST win over the hint.
//
// Regression coverage for the "polyrepl em modo python 'on', mas executa Lua"
// bug (cycle 2026-08-29): the old `print(` heuristic misclassified plain Lua
// scripts (e.g. `print("hi")`, `local x = 1; print(x)`) as Python whenever the
// hint was anything other than "lua". These tests pin the correct behavior.

import { describe, expect, it } from "vitest";
import { detectLanguage } from "../../src/tools/polyrepl.js";

describe("RF-99.detect: detectLanguage routes based on syntax, hint only for ambiguity", () => {
  describe("strong Python signals win over any hint", () => {
    it("def at line start -> python (hint=python)", () => {
      expect(detectLanguage("def f():\n  pass", "python")).toBe("python");
    });
    it("def at line start -> python (hint=lua, the user mode mismatch)", () => {
      expect(detectLanguage("def f():\n  pass", "lua")).toBe("python");
    });
    it("class at line start -> python (hint=lua)", () => {
      expect(detectLanguage("class Foo:\n  pass", "lua")).toBe("python");
    });
    it("import statement at line start -> python (hint=lua)", () => {
      expect(detectLanguage("import os", "lua")).toBe("python");
    });
    it("from-import statement -> python (hint=lua)", () => {
      expect(detectLanguage("from os import path", "lua")).toBe("python");
    });
  });

  describe("strong Lua signals win over any hint", () => {
    it("-- comment at line start -> lua (hint=python)", () => {
      expect(detectLanguage("-- a comment\nprint('hi')", "python")).toBe("lua");
    });
    it("local variable -> lua (hint=python) — REGRESSION: old code returned python", () => {
      // The old `print( && !--` heuristic returned "python" for this script
      // because it contains `print(` and no `--`. The bug was reported on
      // 2026-08-29 with the symptom "polyrepl em modo python 'on' mas
      // executa Lua script".
      expect(detectLanguage("local x = 1; print(x)", "python")).toBe("lua");
    });
    it("function definition -> lua (hint=python) — REGRESSION", () => {
      expect(detectLanguage("function f() return 1 end; print(f())", "python")).toBe("lua");
    });
    it("end keyword at end of line -> lua (hint=python)", () => {
      expect(detectLanguage("for i = 1, 10 do\n  print(i)\nend", "python")).toBe("lua");
    });
    it("do block keyword -> lua (hint=python)", () => {
      expect(detectLanguage("do\n  local x = 1\nend", "python")).toBe("lua");
    });
  });

  describe("print( alone is NOT a strong Python signal", () => {
    // Both Lua and Python have `print(...)` as a built-in. Treating it as a
    // strong Python signal caused plain Lua scripts to be routed to the
    // Python kernel, which then errored on Lua syntax. The fix: `print(` is
    // ambiguous and falls back to the hint.
    it("plain Lua print('hi') with hint=python -> python (hint fallback)", () => {
      // The Lua signal set is empty, the Python signal set is empty
      // (after removing the print heuristic), so the hint wins.
      expect(detectLanguage('print("hi")', "python")).toBe("python");
    });
    it("plain Lua print('hi') with hint=lua -> lua (hint fallback)", () => {
      expect(detectLanguage('print("hi")', "lua")).toBe("lua");
    });
    it("Lua 'local' before print() -> lua even when hint=python — REGRESSION", () => {
      // The combination `local x; print(x)` was the canonical reproduction:
      // before the fix, the print( check ran BEFORE the local check and won.
      expect(detectLanguage("local greeting = 'hi'; print(greeting)", "python")).toBe("lua");
    });
  });

  describe("hint is the tiebreaker for genuinely ambiguous code", () => {
    it("empty code -> hint (default python)", () => {
      expect(detectLanguage("", "python")).toBe("python");
    });
    it("empty code -> hint (lua)", () => {
      expect(detectLanguage("", "lua")).toBe("lua");
    });
    it("whitespace-only code -> hint", () => {
      expect(detectLanguage("   \n  \n", "lua")).toBe("lua");
    });
  });

  describe("indented Python block syntax is detected (defense-in-depth)", () => {
    it("indented line ending in ':' with no Lua keyword -> python", () => {
      // Python: `if True:` is recognized as Python when no Lua markers
      // are present. This heuristic still applies AFTER the print bug fix.
      expect(detectLanguage("if True:\n  pass", "python")).toBe("python");
    });
    it("Lua 'function f():' style with end -> lua wins over colon", () => {
      expect(detectLanguage("function f()\n  return 1\nend", "python")).toBe("lua");
    });
  });
});
