// tests/integration/subtasks-all-repls.test.ts
//
// RF-167: the [SUBTASKS] pipeline runs in EVERY polyrepl backend — Lua,
// Python, JavaScript, Julia, Common Lisp and POSIX shell. With no sub-LLM
// model in the tool ctx, the pipeline degrades to the deterministic synthetic
// trunk (RNF-27) and the envelope still renders the section: that is the
// "processed correctly in every backend" contract, without a network model.
//
// @slow: real interpreter sessions for all six backends.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool, rememberLanguage, resetLiveLanguageForTests, type PolyreplLanguage } from "../../src/tools/polyrepl.js";
import { resetSessionsForTests as resetLuaSessions } from "../../src/tools/luarepl.js";
import { resetSessionsForTests as resetPySessions } from "../../src/tools/pyrepl.js";
import { killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import { resetJuliaSessionsForTests } from "../../src/repl/julia-session.js";
import { resetSbclSessionsForTests } from "../../src/repl/sbcl-session.js";
import { resetMcpManagersForTests, rearmMcpSection, shutdownMcpManagers } from "../../src/mcp/runtime.js";
import { resetMcpSectionForTests } from "../../src/mcp/catalog.js";
import { resetMcpTurnForTests } from "../../src/mcp/turn-budget.js";
import { resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";

let root = "";

function envelopeOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.find((c) => c.type === "text")?.text ?? "";
}

async function run(language: PolyreplLanguage, code: string): Promise<string> {
  rememberLanguage(language, root);
  const result = await polyreplTool.execute(
    "subtasks-all",
    { code, timeout_ms: 120_000 },
    undefined,
    undefined,
    { cwd: root } as never,
  );
  return envelopeOf(result);
}

function resetAll(): void {
  resetLuaSessions();
  resetPySessions();
  killAllJsReplForTests();
  resetShellSessionsForTests();
  resetJuliaSessionsForTests();
  resetSbclSessionsForTests();
  resetLiveLanguageForTests();
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "subtasks-all-"));
  resetMcpManagersForTests();
  resetMcpTurnForTests();
  resetMcpSectionForTests();
  rearmMcpSection();
  resetHelpersGateForTests();
  resetAll();
});

afterEach(async () => {
  resetAll();
  await shutdownMcpManagers();
  resetMcpManagersForTests();
  resetMcpTurnForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

const CASES: Array<{ language: PolyreplLanguage; code: string; label: string }> = [
  { language: "lua", code: "print('ok')", label: "Lua" },
  { language: "python", code: "print('ok')", label: "Python" },
  { language: "js", code: "'ok'", label: "JavaScript" },
  { language: "julia", code: "println(\"ok\")", label: "Julia" },
  { language: "lisp", code: '(format t "ok~%")', label: "Common Lisp" },
  { language: "shell", code: "echo ok", label: "POSIX shell" },
];

describe("RF-167: [SUBTASKS] is produced in every polyrepl backend", () => {
  for (const { language, code, label } of CASES) {
    it(`RF-167: ${label} renders the [SUBTASKS] section (deterministic degradation path)`, async () => {
      const text = await run(language, code);

      expect(text).toContain("## [SUBTASKS]");
      // RNF-27: without a model the pipeline degrades to the synthetic trunk.
      expect(text).toContain("execute input");
      // The backend answer still landed (the pipeline never breaks the turn).
      expect(text).toContain("ok");
    }, 180_000);
  }
});
