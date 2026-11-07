// tests/unit/polyrepl-shell-dispatch.test.ts
// RF-SH-025/099: the consolidated polyrepl tool routes the persisted 'shell'
// hint to the ShellBackend adapter, without disturbing any of the five
// pre-existing backend routes (lua/python/js/julia/lisp).
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { polyreplTool, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import type { PolyreplLanguage } from "../../src/tools/polyrepl.js";
import { DEFAULT_REPL } from "../../src/tools/repl-toggle.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";

const dirs: string[] = [];
function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "shrepl-dispatch-"));
  // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
  useReplScriptMode(dir);
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  resetShellSessionsForTests();
  resetLiveLanguageForTests();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

describe("polyrepl dispatcher additive shell branch (RF-SH-099)", () => {
  it("RF-SH-099a: PolyreplLanguage union now includes 'shell' alongside the existing five variants", () => {
    const sample: PolyreplLanguage = "shell";
    expect(["lua", "python", "js", "julia", "lisp", "shell"]).toContain(sample);
  });

  it("RF-SH-025e: polyrepl.execute routes the persisted shell hint to the shell backend", async () => {
    const root = makeRoot();
    rememberLanguage("shell", root);
    const result = await polyreplTool.execute(
      "route-shell",
      { code: "echo ROUTED_SHELL" },
      undefined,
      undefined,
      { cwd: root },
    );
    expect(result.details.polyreplLanguage).toBe("shell");
    expect(result.details.backend).toBe("shell");
    expect(result.details.ok).toBe(true);
    const text = result.content.find((c) => c.type === "text")?.text ?? "";
    expect(text).toContain("ROUTED_SHELL");
    expect(text).toContain("lang=shell");
  });

  it("RF-SH-025f: a fresh project without a hint routes to DEFAULT_REPL (js on every platform)", async () => {
    const root = makeRoot();
    // RF-NARR-REG (§5.5): the shipped profile routes a fresh project to js.
    if (DEFAULT_REPL === "js") {
      const result = await polyreplTool.execute(
        "route-default",
        { code: "console.log('FRESH_DEFAULT')" },
        undefined,
        undefined,
        { cwd: root },
      );
      expect(result.details.polyreplLanguage).toBe("js");
      const text = result.content.find((c) => c.type === "text")?.text ?? "";
      expect(text).toContain("FRESH_DEFAULT");
    } else {
      const outcome = await polyreplTool
        .execute("route-default", { code: "print('x')" }, undefined, undefined, { cwd: root })
        .then((r) => ({ ok: true as const, r }))
        .catch((e) => ({ ok: false as const, e }));
      if (outcome.ok) {
        expect(outcome.r.details.polyreplLanguage).toBe(DEFAULT_REPL);
      } else {
        expect(String(outcome.e)).toMatch(/RF-79|python/i);
      }
    }
  });
});
